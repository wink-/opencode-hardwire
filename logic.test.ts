import { afterEach, describe, expect, test } from "bun:test"
import path from "node:path"
import {
  boardSummary,
  createService,
  errorText,
  findBoard,
  formatResult,
  HardwireError,
  normalizeOptions,
  sanitizeError,
  truncateText,
  type HardwireService,
} from "./logic.ts"

const FAKE = new URL("./test-fixtures/fake-hardwire.ts", import.meta.url).pathname
const live: HardwireService[] = []
afterEach(() => {
  for (const service of live.splice(0)) service.dispose()
})

function make(overrides: Record<string, unknown> = {}) {
  const config = normalizeOptions({ command: [process.execPath, FAKE], jobTimeoutMs: 5000, ...overrides })
  const logs: string[] = []
  const service = createService(config, { log: (line) => logs.push(line), sleep: async () => {} })
  live.push(service)
  return { service, logs, config }
}

async function rejection(promise: Promise<unknown>): Promise<HardwireError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(HardwireError)
    return error as HardwireError
  }
  throw new Error("expected rejection")
}

describe("normalizeOptions", () => {
  test("defaults are stable and command normalizes", () => {
    const config = normalizeOptions(undefined)
    expect(config.command).toEqual(["hardwire"])
    expect(config.agent).toBe("openai")
    expect(config.startTimeoutMs).toBe(20_000)
    expect(config.httpTimeoutMs).toBe(70_000)
    expect(config.jobTimeoutMs).toBe(300_000)
    expect(config.defaultMonitorSeconds).toBe(3)
    expect(config.maxMonitorSeconds).toBe(20)
    expect(config.maxOutputChars).toBe(40_000)
    expect(config.skillsDir).toBeUndefined()
    expect(config.env).toEqual({})
    expect(normalizeOptions({ command: "hardwire --no-open" }).command).toEqual(["hardwire --no-open"])
    expect(normalizeOptions({ command: ["python3", "-m", "hardwire"], cwd: "." }).cwd).toBe(process.cwd())
    expect(normalizeOptions({ skillsDir: "skills" }).skillsDir).toBe(path.resolve("skills"))
  })

  test("rejects bad and unknown options", () => {
    const bad: Array<[unknown, RegExp]> = [
      [[], /options must be an object/],
      [{ nope: 1 }, /unknown option/],
      [{ command: "" }, /command must be/],
      [{ command: ["python3", ""] }, /command must be/],
      [{ command: 4 }, /command must be/],
      [{ cwd: "" }, /cwd must be/],
      [{ dataDir: 3 }, /dataDir must be/],
      [{ port: 0 }, /port must be/],
      [{ port: 70000 }, /port must be/],
      [{ port: 1.5 }, /port must be/],
      [{ skillsDir: "" }, /skillsDir must be/],
      [{ skillsDir: 3 }, /skillsDir must be/],
      [{ agent: "a b" }, /agent must not contain whitespace/],
      [{ agent: "" }, /agent must be/],
      [{ env: [] }, /env must be an object/],
      [{ env: { A: 1 } }, /env\.A must be a string/],
      [{ startTimeoutMs: 10 }, /startTimeoutMs must be/],
      [{ httpTimeoutMs: 0 }, /httpTimeoutMs must be/],
      [{ jobTimeoutMs: 500 }, /jobTimeoutMs must be/],
      [{ maxMonitorSeconds: 0 }, /maxMonitorSeconds must be/],
      [{ maxMonitorSeconds: 5, defaultMonitorSeconds: 6 }, /defaultMonitorSeconds must be/],
      [{ maxOutputChars: 100 }, /maxOutputChars must be/],
    ]
    for (const [raw, pattern] of bad) expect(() => normalizeOptions(raw)).toThrow(pattern)
  })

  test("accepts full custom options", () => {
    const config = normalizeOptions({ command: ["python3", "-m", "hardwire"], port: 18877, dataDir: "/tmp/d", env: { PATH: "/x" }, maxMonitorSeconds: 10, defaultMonitorSeconds: 2, maxOutputChars: 2000 })
    expect(config.port).toBe(18877)
    expect(config.dataDir).toBe("/tmp/d")
    expect(config.env).toEqual({ PATH: "/x" })
    expect(config.defaultMonitorSeconds).toBe(2)
    expect(config.maxMonitorSeconds).toBe(10)
    expect(config.maxOutputChars).toBe(2000)
  })
})

describe("pure helpers", () => {
  test("sanitizeError removes tokens and collapses whitespace", () => {
    expect(sanitizeError("Open: http://127.0.0.1:1234/?token=secret_VALUE\n stop")).toBe("Open: http://127.0.0.1:1234/?token=*** stop")
    expect(sanitizeError(undefined)).toBe("")
  })

  test("errorText formats HardwireError fields", () => {
    const error = new HardwireError("runner_missing", "needs QEMU", 409, { get: "install QEMU", problems: [{ field: "x" }] })
    expect(errorText(error)).toBe('runner_missing: needs QEMU | install: install QEMU | details: [{"field":"x"}]')
    expect(errorText(new Error("bad token=abc123"))).toBe("bad token=***")
    expect(errorText("plain")).toBe("plain")
  })

  test("truncateText and formatResult cap output", () => {
    expect(truncateText("abcdef", 10)).toBe("abcdef")
    expect(truncateText("abcdefghij", 5)).toBe("abcde\n[truncated 5 chars]")
    expect(formatResult({ a: 1 }, 1000)).toContain('"a": 1')
    expect(formatResult({ big: "x".repeat(200) }, 50)).toContain("[truncated")
  })

  test("board matching and summaries", () => {
    const state = { boards: [{ id: "esp32-c5", name: "ESP32-C5", sim: { runner: "qemu", available: true } }, { id: "uno", name: "Arduino Uno", sim: { runner: "browser", available: true } }] }
    expect(findBoard(state, "ESP32-C5")?.id).toBe("esp32-c5")
    expect(findBoard(state, "arduino uno")?.id).toBe("uno")
    expect(findBoard(state, "none")).toBeUndefined()
    const summary = boardSummary({ id: "uno", name: "Arduino Uno", facts: Array.from({ length: 12 }, (_, i) => `fact ${i}`), traps: ["t1"], flash: [{ with: "avrdude" }], build: { arduino: {} }, pins: { LED: "D13" }, extra: "dropped" })
    expect(summary.facts.length).toBe(8)
    expect(summary.pins).toEqual({ LED: "D13" })
    expect(summary.flash).toEqual(["avrdude"])
    expect((summary as any).extra).toBeUndefined()
  })
})

describe("HardwireService against fake Hardwire", () => {
  test("status starts the daemon, authenticates, summarizes and never logs tokens", async () => {
    const { service, logs } = make()
    const status = await service.status("ses-1")
    expect(status.hardwire).toBe("1.1.22")
    expect(status.connected).toBe(true)
    expect(status.activeChat).toBeNull()
    expect(status.tools.installed).toEqual(["arduino-cli 1.6.1", "qemu-system-riscv32 9.2.2"])
    expect(status.tools.missing).toEqual([{ name: "renode", get: "install Renode from renode.io" }, { name: "esptool", get: "uv tool install esptool" }])
    expect(status.boards.virtualReady).toEqual(["uno", "esp32-c5"])
    expect(status.boards.virtualUnavailable).toEqual([{ id: "esp32-p4", runner: "qemu" }])
    expect(status.usbDevices).toEqual([{ id: "usb-1", board: "uno", mode: "app", port: "/dev/ttyUSB0" }])
    await service.status("ses-1")
    expect(logs.filter((line) => line.includes("server started")).length).toBe(1)
    expect(logs.some((line) => line.includes("tok_initial") || line.includes("ck_fake_cookie"))).toBe(false)
    expect((await service.serve()).baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    const view = await service.browserLink(1000)
    expect(view.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?token=tok_rotated_\d+$/)
    expect(view.note).toContain("Single-use")
    expect(logs.some((line) => line.includes("tok_rotated") || line.includes("ck_fake_cookie"))).toBe(false)
  })

  test("open creates/reuses chats, resolves boards and reports board cards", async () => {
    const { service } = make()
    const first = await service.open("ses-a", { folder: "/tmp/project-a", board: "esp32-c5" })
    expect(first.created).toBe(true)
    expect(first.target).toBe("sim:esp32-c5")
    expect(first.board.id).toBe("esp32-c5")
    expect(first.board.facts[0]).toContain("RISC-V")
    expect(first.board.traps).toHaveLength(1)
    expect(first.board.pins.LED).toBe("27")
    const reused = await service.open("ses-a", { folder: "/tmp/project-a" })
    expect(reused.created).toBe(false)
    expect(reused.chat).toBe(first.chat)
    const otherFolder = await service.open("ses-a", { folder: "/tmp/project-b", board: "uno" })
    expect(otherFolder.created).toBe(true)
    expect(otherFolder.target).toBe("sim:uno")
    expect(otherFolder.chat).not.toBe(first.chat)
    const usb = await service.open("ses-b", { folder: "/tmp/project-a", device: "usb-1" })
    expect(usb.target).toBe("usb-1")
    expect(usb.created).toBe(true)
    expect((await rejection(service.open("ses-c", { folder: "/tmp/project-c", board: "nope" }))).code).toBe("board_unknown")
    const missingRunner = await rejection(service.open("ses-c", { folder: "/tmp/project-c", board: "esp32-p4" }))
    expect(missingRunner.code).toBe("runner_missing")
    expect(missingRunner.get).toContain("QEMU")
    expect((await rejection(service.open("ses-d", { folder: "/tmp/project-d" }))).code).toBe("board_required")
    expect((await rejection(service.open("ses-d", { folder: "/tmp/project-d", device: "usb-404" }))).code).toBe("not_found")
  })

  test("build/flash/monitor map arguments and errors", async () => {
    const { service } = make()
    const opened = await service.open("ses-1", { folder: "/tmp/proj", board: "esp32-c5" })
    expect((await rejection(service.build("ses-none", { path: "." }))).code).toBe("no_chat")
    const built = await service.build("ses-1", { path: "." })
    expect(built.artifact.id).toBe("art-1")
    expect(built.inputs).toEqual({ path: "." })
    const slow = await service.build("ses-1", { path: "slow" })
    expect(slow.artifact.id).toBe("art-slow")
    expect((await rejection(service.build("ses-1", { path: "fail" }))).code).toBe("no_project")
    const flashed = await service.flash("ses-1", { artifact: "art-1" })
    expect(flashed.with).toBe("qemu")
    expect(flashed.inputs).toEqual({ device: "sim:esp32-c5", artifact: "art-1" })
    const flashedPath = await service.flash("ses-1", { path: "blink.merged.bin" })
    expect(flashedPath.inputs).toEqual({ device: "sim:esp32-c5", path: "blink.merged.bin" })
    expect((await rejection(service.flash("ses-1", { device: "sim:fail", artifact: "art-1" }))).code).toBe("no_page")
    expect((await rejection(service.flash("ses-1", { path: "missing" }))).code).toBe("not_found")

    const usb = await service.open("ses-usb", { folder: "/tmp/proj", device: "usb-1" })
    expect(usb.target).toBe("usb-1")
    const needConfirm = await rejection(service.flash("ses-usb", { artifact: "art-1" }))
    expect(needConfirm.code).toBe("confirm_required")
    const confirmed = await service.flash("ses-usb", { artifact: "art-1", confirm: true })
    expect(confirmed.with).toBe("avrdude")
    expect(confirmed.inputs).toEqual({ device: "usb-1", artifact: "art-1" })

    const monitored = await service.monitor("ses-1")
    expect(monitored.lines).toEqual(["blink: start", "blink: on", "blink: off"])
    expect(monitored.inputs).toEqual({ device: "sim:esp32-c5", seconds: 3 })
    const custom = await service.monitor("ses-1", { seconds: 7, send: "help\n", until: "commands", baud: 115200, device: "sim:uno" })
    expect(custom.found).toBe(true)
    expect(custom.inputs).toEqual({ device: "sim:uno", seconds: 7, send: "help\n", until: "commands", baud: 115200 })
    expect((await rejection(service.monitor("ses-1", { seconds: 0 }))).code).toBe("invalid_arguments")
    expect((await rejection(service.monitor("ses-1", { seconds: 99 }))).code).toBe("invalid_arguments")
    expect(opened.chat).toBeTruthy()
  })

  test("virtual actions pass the right verb arguments", async () => {
    const { service } = make()
    await service.open("ses-v", { folder: "/tmp/proj", board: "esp32-c5" })
    const pins = await service.virtual("ses-v", { action: "pins" })
    expect(pins.map.LED).toBe("27")
    expect(pins.inputs).toEqual({ device: "sim:esp32-c5" })
    const logic = await service.virtual("ses-v", { action: "logic", channels: [0, 1], decode: "i2c", window_ms: 100, mode: 1, baud: 115200 })
    expect(logic.inputs).toEqual({ device: "sim:esp32-c5", channels: [0, 1], decode: "i2c", window_ms: 100, mode: 1, baud: 115200 })
    const shot = await service.virtual("ses-v", { action: "screenshot" })
    expect(shot.width).toBe(240)
    const reset = await service.virtual("ses-v", { action: "reset" })
    expect(reset.into).toBe("app")
    const sim = await service.virtual("ses-v", { action: "simulate", press: "a", ms: 150 })
    expect(sim.inputs).toEqual({ device: "sim:esp32-c5", press: "a", ms: 150 })
    const simSet = await service.virtual("ses-v", { action: "simulate", set: "knob", value: 75 })
    expect(simSet.inputs).toEqual({ device: "sim:esp32-c5", set: "knob", value: 75 })
    const debug = await service.virtual("ses-v", { action: "debug", debugAction: "registers" })
    expect(debug.action).toBe("registers")
    expect(debug.registers.pc).toBe("0x4084bba0")
    expect((await rejection(service.virtual("ses-v", { action: "debug" }))).code).toBe("invalid_arguments")
    expect((await rejection(service.virtual("ses-v", { action: "nope" }))).code).toBe("invalid_arguments")
    const real = await service.open("ses-real", { folder: "/tmp/proj", device: "usb-1" })
    expect(real.target).toBe("usb-1")
    expect((await rejection(service.virtual("ses-real", { action: "pins" }))).code).toBe("not_virtual")
  })

  test("start failures are clear and cleanup kills the child", async () => {
    const { service: missing } = make({ command: ["/definitely/no/hardwire-binary"] })
    const enoent = await rejection(missing.status("s"))
    expect(enoent.code).toBe("command_not_found")
    expect(errorText(enoent)).toContain("Could not start Hardwire")

    const config = normalizeOptions({ command: [process.execPath, "-e", "console.error('boom'); process.exit(2)"] })
    const exitedService = createService(config)
    live.push(exitedService)
    const exited = await rejection(exitedService.status("s"))
    expect(exited.code).toBe("exited")
    expect(errorText(exited)).toContain("code=2")
    expect(errorText(exited)).toContain("boom")

    const slow = createService(normalizeOptions({ command: [process.execPath, "-e", "setInterval(()=>{},1000)"], startTimeoutMs: 1000 }))
    live.push(slow)
    const timeout = await rejection(slow.status("s"))
    expect(timeout.code).toBe("start_timeout")
    expect(errorText(timeout)).toContain("1000 ms")
  })

  test("dispose stops the daemon and later calls fail closed", async () => {
    const { service } = make()
    await service.status("s")
    service.dispose()
    const after = await rejection(service.status("s"))
    expect(after.code).toBe("disposed")
    service.dispose()
  })
})
