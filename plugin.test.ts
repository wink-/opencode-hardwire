import { afterEach, describe, expect, mock, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

const definitions: any[] = []
mock.module("@opencode/plugin", () => ({
  Plugin: {
    define(definition: any) {
      definitions.push(definition)
      return definition
    },
  },
}))

const plugin = (await import("./index.ts")).default as any
const FAKE = new URL("./test-fixtures/fake-hardwire.ts", import.meta.url).pathname
const PROJECT = "/tmp/hardwire-plugin-test/project"
const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) {
    try {
      await cleanup()
    } catch {}
  }
})

function makeCtx(options: Record<string, unknown> = {}) {
  const tools = new Map<string, any>()
  let disposed = 0
  const rpcDefs: Array<{ definition: any; handlers: Record<string, (input: any) => any> }> = []
  let rpcDisposed = 0
  const skillDefs: any[] = []
  let skillDisposed = 0
  const ctx = {
    skill: {
      transform: async (callback: (editor: { add(skill: any): void }) => void) => {
        callback({
          add(skill: any) {
            skillDefs.push(skill)
          },
        })
        return {
          dispose: async () => {
            skillDisposed++
          },
        }
      },
    },
    rpc: {
      register(definition: any, handlers: Record<string, (input: any) => any>) {
        rpcDefs.push({ definition, handlers })
        return {
          dispose: async () => {
            rpcDisposed++
          },
        }
      },
    },
    options: { command: [process.execPath, FAKE], ...options },
    location: { directory: PROJECT },
    session: {
      get: async ({ sessionID }: { sessionID: string }) => ({ id: sessionID, location: { directory: PROJECT } }),
    },
    tool: {
      transform: async (callback: (editor: { add(tool: any): void }) => void) => {
        callback({
          add(tool: any) {
            tools.set(tool.name, tool)
          },
        })
        return {
          dispose: async () => {
            disposed++
          },
        }
      },
      list: async () => [...tools.values()],
    },
  }
  return { ctx, tools, disposed: () => disposed, rpcDefs, rpcDisposed: () => rpcDisposed, skillDefs, skillDisposed: () => skillDisposed }
}

function parse(content: string): any {
  try {
    return JSON.parse(content)
  } catch {
    return content
  }
}

describe("opencode-hardwire plugin", () => {
  test("registers eight tools, the hardwire skill and the RPC, and exposes the workflow through tool execute", async () => {
    expect(plugin.id).toBe("opencode.hardwire")
    const { ctx, tools, disposed, rpcDefs, rpcDisposed, skillDefs, skillDisposed } = makeCtx()
    const cleanup = await plugin.setup(ctx)
    cleanups.push(cleanup)
    expect([...tools.keys()].sort()).toEqual([
      "hardwire_build",
      "hardwire_flash",
      "hardwire_monitor",
      "hardwire_open",
      "hardwire_skill",
      "hardwire_status",
      "hardwire_view",
      "hardwire_virtual",
    ])
    expect(skillDefs.length).toBe(1)
    expect(skillDefs[0].id).toBe("hardwire")
    expect(skillDefs[0].name).toBe("Hardwire")
    expect(skillDefs[0].path).toBe("skill://hardwire/SKILL.md")
    expect(skillDefs[0].content).toContain("hardwire_skill")
    expect(skillDefs[0].content).toContain("confirm: true")

    const status = await tools.get("hardwire_status").execute({}, { sessionID: "ses-1" })
    const statusData = parse(status.content)
    expect(statusData.hardwire).toBe("1.1.28")
    expect(statusData.boards.virtualReady).toContain("esp32-c5")

    const opened = parse((await tools.get("hardwire_open").execute({ board: "esp32-c5" }, { sessionID: "ses-1" })).content)
    expect(opened.created).toBe(true)
    expect(opened.folder).toBe(path.resolve(PROJECT))
    expect(opened.target).toBe("sim:esp32-c5")
    expect(opened.board.id).toBe("esp32-c5")
    expect(opened.board.pins.LED).toBe("27")

    const reopened = parse((await tools.get("hardwire_open").execute({}, { sessionID: "ses-1" })).content)
    expect(reopened.created).toBe(false)
    expect(reopened.chat).toBe(opened.chat)

    const built = parse((await tools.get("hardwire_build").execute({}, { sessionID: "ses-1" })).content)
    expect(built.artifact.id).toBe("art-1")
    expect(built.inputs).toEqual({ path: "." })
    const builtFramework = parse((await tools.get("hardwire_build").execute({ path: "sub", framework: "arduino" }, { sessionID: "ses-1" })).content)
    expect(builtFramework.inputs).toEqual({ path: "sub", framework: "arduino" })

    const flashed = parse((await tools.get("hardwire_flash").execute({ artifact: "art-1" }, { sessionID: "ses-1" })).content)
    expect(flashed.with).toBe("qemu")
    const flashedPath = parse((await tools.get("hardwire_flash").execute({ path: "blink.merged.bin" }, { sessionID: "ses-1" })).content)
    expect(flashedPath.inputs.path).toBe("blink.merged.bin")

    const monitored = parse((await tools.get("hardwire_monitor").execute({ seconds: 2 }, { sessionID: "ses-1" })).content)
    expect(monitored.lines).toEqual(["blink: start", "blink: on", "blink: off"])
    expect(monitored.inputs).toEqual({ device: "sim:esp32-c5", seconds: 2 })

    const pins = parse((await tools.get("hardwire_virtual").execute({ action: "pins" }, { sessionID: "ses-1" })).content)
    expect(pins.map.LED).toBe("27")
    const view = parse((await tools.get("hardwire_view").execute({}, { sessionID: "ses-1" })).content)
    expect(view.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?token=tok_rotated_\d+$/)
    expect(view.note).toContain("Single-use")
    expect(rpcDefs.length).toBe(1)
    expect(rpcDefs[0].definition.id).toBe("opencode.hardwire")
    expect(Object.keys(rpcDefs[0].definition.methods)).toEqual(["view"])
    const rpcView = await rpcDefs[0].handlers.view({})
    expect(rpcView.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?token=tok_rotated_\d+$/)
    expect(rpcView.note).toContain("Single-use")
    await expect(rpcDefs[0].handlers.view({ unexpected: true })).rejects.toThrow(/takes no arguments/)
    const shot = parse((await tools.get("hardwire_virtual").execute({ action: "screenshot" }, { sessionID: "ses-1" })).content)
    expect(shot.width).toBe(240)

    const unknown = (await tools.get("hardwire_open").execute({ board: "nope" }, { sessionID: "ses-1" })).content
    expect(unknown).toStartWith("hardwire error: board_unknown:")
    const both = (await tools.get("hardwire_open").execute({ board: "uno", device: "usb-1" }, { sessionID: "ses-1" })).content
    expect(both).toBe("hardwire error: invalid_arguments: Give board (virtual) or device (USB), not both")

    await cleanup()
    cleanups.pop()
    expect(disposed()).toBeGreaterThan(0)
    expect(rpcDisposed()).toBe(1)
    expect(skillDisposed()).toBe(1)
    const after = (await tools.get("hardwire_status").execute({}, { sessionID: "ses-1" })).content
    expect(after).toStartWith("hardwire error: disposed:")
  })

  test("resolves relative folders from the OpenCode session directory and supports devices", async () => {
    const { ctx, tools } = makeCtx()
    const cleanup = await plugin.setup(ctx)
    cleanups.push(cleanup)
    const opened = parse((await tools.get("hardwire_open").execute({ folder: "sub", board: "uno" }, { sessionID: "ses-2" })).content)
    expect(opened.folder).toBe(path.resolve(PROJECT, "sub"))
    expect(opened.target).toBe("sim:uno")
    const usb = parse((await tools.get("hardwire_open").execute({ folder: "sub", device: "usb-1" }, { sessionID: "ses-2" })).content)
    expect(usb.target).toBe("usb-1")
    const refused = (await tools.get("hardwire_flash").execute({ artifact: "art-1" }, { sessionID: "ses-2" })).content
    expect(refused).toStartWith("hardwire error: confirm_required:")
    const ok = parse((await tools.get("hardwire_flash").execute({ artifact: "art-1", confirm: true }, { sessionID: "ses-2" })).content)
    expect(ok.with).toBe("avrdude")
    const notVirtual = (await tools.get("hardwire_virtual").execute({ action: "pins" }, { sessionID: "ses-2" })).content
    expect(notVirtual).toStartWith("hardwire error: not_virtual:")
  })

  test("invalid options fail closed at setup", async () => {
    const { ctx } = makeCtx({ port: "nope" })
    await expect(plugin.setup(ctx)).rejects.toThrow(/port must be an integer/)
    const unknown = makeCtx({ mystery: true })
    await expect(plugin.setup(unknown.ctx)).rejects.toThrow(/unknown option/)
    const badSkills = makeCtx({ skillsDir: "" })
    await expect(plugin.setup(badSkills.ctx)).rejects.toThrow(/skillsDir must be a non-empty string/)
  })

  test("hardwire_skill lists and reads Hardwire-style skills, sections and needs", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "hardwire-skill-test-"))
    try {
      mkdirSync(path.join(dir, "sample"), { recursive: true })
      writeFileSync(
        path.join(dir, "sample.md"),
        "# Sample skill\nWhen: testing skills\n\nAlways text in {dir}.\n\n## first: First section\nNeeds: second\nFirst body.\n\n## second: Second section\nSecond body.\n",
      )
      writeFileSync(path.join(dir, "sample", "extra.md"), "# Extra page\n\nExtra body.\n")
      const { ctx, tools } = makeCtx({ skillsDir: dir })
      const cleanup = await plugin.setup(ctx)
      cleanups.push(cleanup)
      const skillTool = tools.get("hardwire_skill")
      const list = parse((await skillTool.execute({}, { sessionID: "ses-1" })).content)
      expect(list.skills.length).toBe(1)
      expect(list.skills[0].name).toBe("sample")
      expect(list.skills[0].title).toBe("Sample skill")
      expect(list.skills[0].when).toBe("testing skills")
      expect(list.skills[0].sections.map((s: any) => s.id)).toEqual(["first", "second", "extra"])

      const overview = (await skillTool.execute({ name: "sample" }, { sessionID: "ses-1" })).content
      expect(overview).toContain("# Sample skill")
      expect(overview).toContain("When: testing skills")
      expect(overview).toContain(`Always text in ${path.join(dir, "sample")}.`)
      expect(overview).toContain("sample/first — First section")

      const first = (await skillTool.execute({ name: "sample", section: "first" }, { sessionID: "ses-1" })).content
      expect(first).toContain("# Sample skill — First section")
      expect(first).toContain("Always text in")
      expect(first).toContain("## Second section")
      expect(first).toContain("Second body.")
      expect(first).toContain("## First section")
      expect(first).toContain("First body.")
      expect(first.indexOf("## Second section")).toBeLessThan(first.indexOf("## First section"))

      const extra = (await skillTool.execute({ name: "sample", section: "extra" }, { sessionID: "ses-1" })).content
      expect(extra).toContain("# Sample skill — Extra page")
      expect(extra).toContain("Extra body.")

      expect((await skillTool.execute({ name: "nope" }, { sessionID: "ses-1" })).content).toStartWith("hardwire error: skill_unknown:")
      expect((await skillTool.execute({ name: "sample", section: "nope" }, { sessionID: "ses-1" })).content).toStartWith("hardwire error: skill_unknown:")
      expect((await skillTool.execute({ section: "first" }, { sessionID: "ses-1" })).content).toBe("hardwire error: invalid_arguments: section requires name")
      expect((await skillTool.execute({ name: 42 }, { sessionID: "ses-1" })).content).toBe("hardwire error: invalid_arguments: name must be a non-empty skill name")
      expect((await skillTool.execute({ name: "sample", section: "Bad Id" }, { sessionID: "ses-1" })).content).toBe("hardwire error: invalid_arguments: section must be a section id like swd or protocol")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("hardwire_skill reports a clear error when the skills folder cannot be found", async () => {
    const { ctx, tools } = makeCtx()
    const cleanup = await plugin.setup(ctx)
    cleanups.push(cleanup)
    const unavailable = (await tools.get("hardwire_skill").execute({}, { sessionID: "ses-1" })).content
    expect(unavailable).toStartWith("hardwire error: skills_unavailable:")
    expect(unavailable).toContain("skillsDir")
  })
})
