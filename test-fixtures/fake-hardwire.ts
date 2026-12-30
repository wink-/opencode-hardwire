// A tiny fake Hardwire server for tests: token exchange, cookie + Origin checks, state/sessions/boards/run.
// Started as a child process by the plugin under test; prints the same Open: link format Hardwire prints.
let token = "tok_initial"
const cookie = "ck_fake_cookie"
let tokenUses = 0
const sessions: any[] = []
let chatCount = 0
let slowWaits = 0

const boards = [
  { id: "uno", name: "Arduino Uno", chip: "ATmega328P", vendor: "Microchip", arch: "avr", cpu: "1 AVR core, 8 bits, at 16 MHz", flash_kb: 32, ram_kb: 2, sim: { runner: "browser", available: true } },
  { id: "esp32-c5", name: "ESP32-C5", chip: "ESP32-C5", vendor: "Espressif", arch: "riscv32", cpu: "1 RISC-V core at 240 MHz", flash_kb: 4096, ram_kb: 384, sim: { runner: "qemu", available: true } },
  { id: "esp32-p4", name: "ESP32-P4", chip: "ESP32-P4", vendor: "Espressif", arch: "riscv32", cpu: "2 RISC-V cores at 400 MHz", flash_kb: 4096, ram_kb: 768, sim: { runner: "qemu", available: false } },
  { id: "esp32-s2", name: "ESP32-S2", chip: "ESP32-S2", vendor: "Espressif", arch: "xtensa", cpu: "1 Xtensa LX7 core", flash_kb: 4096, ram_kb: 320 },
]
const cards: Record<string, any> = {
  "esp32-c5": {
    ...boards[1],
    facts: ["RISC-V microcontroller with Wi-Fi 6, Bluetooth LE, Thread and Zigbee."],
    traps: ["QEMU has no pins, screen or LED parts."],
    pins: { LED: "27", "serial TX": "11", "serial RX": "12" },
    build: { arduino: { fqbn: "esp32:esp32:esp32c5" }, "esp-idf": { target: "esp32c5" } },
    flash: [{ with: "esptool", chip: "esp32c5", address: "0x2000" }],
    sim: { runner: "qemu", machine: "esp32c5" },
  },
  uno: { ...boards[0], facts: ["Classic 8-bit board."], traps: [], pins: { LED: "D13" }, build: { arduino: { fqbn: "arduino:avr:uno" } }, flash: [{ with: "avrdude", chip: "atmega328p" }] },
}
const tools = [
  { name: "arduino-cli", version: "1.6.1", path: "/usr/bin/arduino-cli" },
  { name: "qemu-system-riscv32", version: "9.2.2", path: "/usr/bin/qemu-system-riscv32" },
  { name: "renode", version: null, path: null, get: "install Renode from renode.io" },
  { name: "esptool", version: "5.3.1", path: null, get: "uv tool install esptool" },
]
const devices = [{ id: "usb-1", board: "uno", mode: "app", port: "/dev/ttyUSB0" }]
const agents = [{ id: "openai", name: "OpenAI" }, { id: "claude", name: "Claude" }]

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } })
const refused = (status: number, code: string, message: string, extra: Record<string, unknown> = {}) => json(status, { error: { code, message, ...extra } })

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(req) {
    const url = new URL(req.url)
    const port = server.port
    const host = req.headers.get("host") ?? ""
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return refused(421, "wrong_host", "Hardwire answers only to its own address.")
    const origin = req.headers.get("origin")
    const cookieHeader = req.headers.get("cookie") ?? ""
    const inside = cookieHeader.split(";").some((part) => part.trim() === `hardwire_${port}=${cookie}`)

    if (url.pathname === "/" && url.searchParams.has("token")) {
      const got = url.searchParams.get("token") ?? ""
      if (got === token) {
        token = "tok_rotated_" + (++tokenUses)
        console.log(`  Another browser: http://127.0.0.1:${port}/?token=${token}`)
        return new Response("", { status: 303, headers: { Location: "/", "Set-Cookie": `hardwire_${port}=${cookie}; HttpOnly; SameSite=Strict; Path=/` } })
      }
      if (!inside) return new Response("open the link", { status: 401, headers: { "Content-Type": "text/html" } })
      return new Response("ok", { status: 200 })
    }
    if (url.pathname === "/" && inside) return new Response("<title>Hardwire</title>", { status: 200, headers: { "Content-Type": "text/html", "Set-Cookie": `hardwire_${port}=${cookie}; HttpOnly; SameSite=Strict; Path=/` } })
    if (url.pathname.startsWith("/api/")) {
      if (!inside) return refused(401, "no_access", "Open the link that Hardwire printed in your terminal.")
      if (req.method !== "GET" && origin !== `http://127.0.0.1:${port}`) return refused(403, "other_origin", "Only the Hardwire page may do this.")
    }

    if (req.method === "GET" && url.pathname === "/api/state") {
      return json(200, { version: "1.1.22", home: "/tmp/fake-home", sessions, agents, boards, devices, tools, jobs: [] })
    }
    if (req.method === "POST" && url.pathname === "/api/sessions") {
      const body = await req.json()
      if (!body.cwd || typeof body.cwd !== "string") return refused(400, "invalid_arguments", "cwd is missing")
      if (!agents.some((a) => a.id === body.agent)) return refused(404, "not_found", `There is no agent called ${JSON.stringify(body.agent)}`)
      if (body.target && !/^(sim:|usb-)/.test(body.target)) return refused(400, "invalid_arguments", "bad target")
      const row = { id: "chat-" + (++chatCount), parent: null, can_prompt: true, title: body.title ?? "Untitled", agent: body.agent, cwd: body.cwd, target: body.target ?? null, status: "ready", archived: false, updated_at: Date.now() }
      sessions.push(row)
      return json(200, row)
    }
    const boardMatch = /^\/api\/boards\/([^/]+)$/.exec(url.pathname)
    if (req.method === "GET" && boardMatch) {
      const id = decodeURIComponent(boardMatch[1])
      if (!cards[id]) return refused(404, "not_found", "There is no board " + id)
      return json(200, cards[id])
    }
    if (req.method === "POST" && url.pathname === "/api/run") {
      const body = await req.json()
      const { session: sid, name, arguments: args = {} } = body ?? {}
      const chat = sessions.find((s) => s.id === sid)
      if (!chat) return refused(404, "not_found", "That chat does not exist any more.")
      if (name === "wait") {
        const job = args.job
        if (job === "build-slow") {
          slowWaits++
          if (slowWaits < 2) return json(200, { job, state: "running", line: "compiling..." })
          return json(200, { job, state: "done", result: { artifact: { id: "art-slow", name: "slow.hex", size: 99 }, inputs: args } })
        }
        return json(200, { job, state: "failed", error: { code: "not_found", message: "There is no job " + job } })
      }
      if (name === "build") {
        if (args.path === "fail") return json(200, { job: "build-fail", state: "failed", error: { code: "no_project", message: "no .ino sketch found" } })
        if (args.path === "slow") return json(200, { job: "build-slow", state: "running", line: "compiling..." })
        return json(200, { job: "build-1", state: "done", result: { artifact: { id: "art-1", name: "blink.ino.hex", size: 5753, sha256: "abc123" }, memory: { flash: 2038, ram: 222 }, seconds: 0.78, inputs: args } })
      }
      if (name === "flash") {
        if (args.path === "missing") return json(200, { job: "flash-missing", state: "failed", error: { code: "not_found", message: "There is no file missing." } })
        if (args.device === "sim:fail") return refused(409, "no_page", "The virtual Uno runs in the Hardwire page, and no page has this chat open.")
        return json(200, { job: "flash-1", state: "done", result: { device: args.device, artifact: args.artifact ?? "from-path", with: args.device?.startsWith("sim:") ? "qemu" : "avrdude", inputs: args } })
      }
      if (name === "monitor") {
        return json(200, { job: "monitor-1", state: "done", result: { lines: ["blink: start", "blink: on", "blink: off"], found: Boolean(args.until), inputs: args } })
      }
      if (name === "pins") return json(200, { job: "pins-1", state: "done", result: { board: "esp32-c5", map: { LED: "27" }, pins: [{ name: "GPIO27", line: 1 }], inputs: args } })
      if (name === "logic") return json(200, { job: "logic-1", state: "done", result: { decoded: args.decode ?? null, events: [], inputs: args } })
      if (name === "screenshot") return json(200, { job: "screenshot-1", state: "done", result: { image: "data:image/png;base64,AAAA", width: 240, height: 240, inputs: args } })
      if (name === "reset") return json(200, { job: "reset-1", state: "done", result: { device: args.device, into: args.into ?? "app", inputs: args } })
      if (name === "simulate") return json(200, { job: "simulate-1", state: "done", result: { device: args.device, inputs: args } })
      if (name === "debug") return json(200, { job: "debug-1", state: "done", result: { halted: true, action: args.action, registers: { pc: "0x4084bba0" }, inputs: args } })
      return refused(400, "invalid_arguments", "There is no verb " + JSON.stringify(name))
    }
    return refused(404, "not_found", "There is no " + req.method + " " + url.pathname)
  },
})

console.log(`  Hardwire 1.1.22\n  Open: http://127.0.0.1:${server.port}/?token=${token}\n  Stop: Ctrl+C`)
process.on("SIGTERM", () => {
  server.stop(true)
  process.exit(0)
})
