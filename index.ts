import { Plugin } from "@opencode/plugin"
import path from "node:path"
import { createService, errorText, formatResult, HardwireError, normalizeOptions, truncateText } from "./logic.ts"
import { HardwareSkills } from "./hardwire-skills.ts"
import {
  HARDWIRE_SKILL_CONTENT,
  HARDWIRE_SKILL_DESCRIPTION,
  HARDWIRE_SKILL_ID,
  HARDWIRE_SKILL_NAME,
  HARDWIRE_SKILL_PATH,
} from "./skill.ts"

type ToolContext = { sessionID?: string; agent?: string; messageID?: string }
type RpcRegistration = { dispose?: () => Promise<void> | void }
type Ctx = {
  options?: unknown
  location?: { directory?: string }
  session?: { get?(input: { sessionID: string }): Promise<any> }
  tool?: {
    transform(callback: (editor: { add(tool: any): void }) => void): Promise<{ dispose?: () => Promise<void> | void }>
    list?(): Promise<readonly any[]>
  }
  skill?: {
    transform(callback: (editor: { add(skill: any): void }) => void): Promise<{ dispose?: () => Promise<void> | void }>
  }
  rpc?: {
    register(
      definition: any,
      handlers: Record<string, (input: any, context?: any) => any>,
    ): Promise<RpcRegistration> | RpcRegistration
  }
}

// Verified against Hardwire 1.1.19 through 1.4.1 (scripts/patch-hardwire.py covers them all; 1.2.0 and later answer #workbench themselves, so nothing is injected there).
// Server-plugin RPC for the Desktop GUI half (opencode-hardwire): it asks for a fresh single-use
// Hardwire UI link to show in its embedded workbench panel.
const RPC_ID = "opencode.hardwire"
const RPC_VIEW_INPUT = { type: "object", properties: {}, additionalProperties: false }
const RPC_VIEW_OUTPUT = {
  type: "object",
  properties: {
    url: { type: "string" },
    note: { type: "string" },
    error: { type: "string" },
  },
  required: ["note"],
  additionalProperties: false,
}

export default Plugin.define({
  id: "opencode.hardwire",
  async setup(rawCtx) {
    const ctx = rawCtx as unknown as Ctx
    const config = normalizeOptions(ctx.options ?? {})
    const service = createService(config, { log: (message) => console.error(message) })
    const hardwareSkills = new HardwareSkills({
      skillsDir: config.skillsDir,
      cwd: config.cwd,
      command: config.command,
      env: config.env,
    })
    const keyOf = (toolContext?: ToolContext) => toolContext?.sessionID ?? "default"

    const sessionFolder = async (toolContext?: ToolContext): Promise<string> => {
      if (toolContext?.sessionID && typeof ctx.session?.get === "function") {
        try {
          const session = await ctx.session.get({ sessionID: toolContext.sessionID })
          const directory = session?.location?.directory ?? session?.directory
          if (typeof directory === "string" && directory) return path.resolve(directory)
        } catch {}
      }
      return path.resolve(ctx.location?.directory ?? process.cwd())
    }

    const resolveFolder = async (folder: string | undefined, toolContext?: ToolContext): Promise<string> => {
      const base = await sessionFolder(toolContext)
      if (folder === undefined) return base
      if (typeof folder !== "string" || !folder.trim()) throw new HardwireError("invalid_arguments", "folder must be a non-empty path")
      return path.resolve(base, folder)
    }

    const cleanInput = (input: any) => (input && typeof input === "object" ? input : {})

    const tools: any[] = [
      {
        name: "hardwire_status",
        description:
          "Show Hardwire status: version, installed/missing board tools, virtual boards ready now (in-page browser boards and QEMU/Renode headless boards), USB devices, and the active Hardwire chat for this OpenCode session. Starts the local Hardwire daemon on first use.",
        options: { codemode: true },
        input: { type: "object", properties: {}, additionalProperties: false },
        execute: async (_input: any, toolContext?: ToolContext) => {
          try {
            return { content: formatResult(await service.status(keyOf(toolContext)), config.maxOutputChars) }
          } catch (error) {
            return { content: `hardwire error: ${errorText(error)}` }
          }
        },
      },
      {
        name: "hardwire_skill",
        description:
          "List or read Hardwire's built-in hardware know-how skills from the installed Hardwire package (bare-metal, fast-graphics, github-leapfrog, print3d-enclosure, reverse-engineering, schematic-to-breadboard, sensor-driver, team-scale). No name lists skills and their sections; name gives the overview; name + section returns that section plus any sections it needs. Use before writing drivers, decoding crashes, designing enclosures or starting from open-source hardware projects.",
        options: { codemode: true },
        input: {
          type: "object",
          properties: {
            name: { type: "string", description: "Skill name from the list, e.g. bare-metal, fast-graphics, github-leapfrog, print3d-enclosure, reverse-engineering, schematic-to-breadboard, sensor-driver, team-scale" },
            section: { type: "string", description: "Optional section id within the skill, e.g. swd or protocol; requires name" },
          },
          additionalProperties: false,
        },
        execute: async (input: any) => {
          try {
            const data = cleanInput(input)
            if (data.name !== undefined && (typeof data.name !== "string" || !data.name.trim())) {
              throw new HardwireError("invalid_arguments", "name must be a non-empty skill name")
            }
            if (data.section !== undefined && (typeof data.section !== "string" || !data.section.trim())) {
              throw new HardwireError("invalid_arguments", "section must be a non-empty section id")
            }
            if (data.section !== undefined && data.name === undefined) {
              throw new HardwireError("invalid_arguments", "section requires name")
            }
            if (data.name === undefined) {
              return { content: formatResult(hardwareSkills.list(), config.maxOutputChars) }
            }
            const text = hardwareSkills.read(String(data.name), data.section === undefined ? undefined : String(data.section))
            return { content: truncateText(text, config.maxOutputChars) }
          } catch (error) {
            return { content: `hardwire error: ${errorText(error)}` }
          }
        },
      },
      {
        name: "hardwire_open",
        description:
          "Open or reuse the Hardwire chat for this OpenCode session, folder and board. board is a virtual board id or name (for example esp32-c5 for headless QEMU or uno for the in-page browser simulator); device is a USB board id from hardwire_status. Returns the chat, target and board card (pins, facts, traps, build/flash methods). Call before build/flash/monitor/virtual.",
        options: { codemode: true },
        input: {
          type: "object",
          properties: {
            board: { type: "string", description: "Virtual board id or name, e.g. esp32-c5, esp32-c61, esp32-h2, esp32-p4, uno, pico, esp32-s3, esp32-c3, esp32-c6" },
            device: { type: "string", description: "USB device id from hardwire_status (real board)" },
            folder: { type: "string", description: "Project folder; defaults to this OpenCode session's directory" },
            title: { type: "string", description: "Optional new-chat title" },
          },
          additionalProperties: false,
        },
        execute: async (input: any, toolContext?: ToolContext) => {
          try {
            const data = cleanInput(input)
            if (data.board !== undefined && data.device !== undefined) throw new HardwireError("invalid_arguments", "Give board (virtual) or device (USB), not both")
            if (data.board !== undefined && typeof data.board !== "string") throw new HardwireError("invalid_arguments", "board must be a string")
            if (data.device !== undefined && typeof data.device !== "string") throw new HardwireError("invalid_arguments", "device must be a string")
            if (data.title !== undefined && typeof data.title !== "string") throw new HardwireError("invalid_arguments", "title must be a string")
            const folder = await resolveFolder(data.folder, toolContext)
            return { content: formatResult(await service.open(keyOf(toolContext), { folder, board: data.board, device: data.device, title: data.title }), config.maxOutputChars) }
          } catch (error) {
            return { content: `hardwire error: ${errorText(error)}` }
          }
        },
      },
      {
        name: "hardwire_build",
        description:
          "Build the project in the active Hardwire chat (Arduino CLI, PlatformIO, ESP-IDF or Pico SDK as the board card says). Returns the artifact id, name, size and hash to pass to hardwire_flash. The path is relative to the chat folder (default '.').",
        options: { codemode: true },
        input: {
          type: "object",
          properties: {
            path: { type: "string", description: "Project folder or sketch relative to the chat folder; default '.'" },
            framework: { type: "string", enum: ["arduino", "platformio", "esp-idf", "pico-sdk"], description: "Force a build framework" },
          },
          additionalProperties: false,
        },
        execute: async (input: any, toolContext?: ToolContext) => {
          try {
            const data = cleanInput(input)
            if (data.path !== undefined && typeof data.path !== "string") throw new HardwireError("invalid_arguments", "path must be a string")
            if (data.framework !== undefined && !["arduino", "platformio", "esp-idf", "pico-sdk"].includes(data.framework)) {
              throw new HardwireError("invalid_arguments", "framework must be arduino, platformio, esp-idf or pico-sdk")
            }
            return { content: formatResult(await service.build(keyOf(toolContext), { path: data.path, framework: data.framework }), config.maxOutputChars) }
          } catch (error) {
            return { content: `hardwire error: ${errorText(error)}` }
          }
        },
      },
      {
        name: "hardwire_flash",
        description:
          "Flash a built artifact (artifact id from hardwire_build) or an image/project path (relative to the chat folder) to the active board. Virtual boards (sim:<id>) run it in their simulator; with no Hardwire page open use a QEMU board such as esp32-c5 (in-page Uno/Pico/ESP32-S3/C3/C6 need the Hardwire page open). Flashing a real USB board requires confirm: true.",
        options: { codemode: true },
        input: {
          type: "object",
          properties: {
            artifact: { type: "string", description: "Artifact id returned by hardwire_build" },
            path: { type: "string", description: "Project folder or image file relative to the chat folder" },
            offset: { type: "string", description: "Only for a .bin image; where it goes in flash" },
            device: { type: "string", description: "Device override, e.g. sim:esp32-c5; default is the chat's board" },
            confirm: { type: "boolean", description: "Must be true to flash a real USB board" },
          },
          additionalProperties: false,
        },
        execute: async (input: any, toolContext?: ToolContext) => {
          try {
            const data = cleanInput(input)
            return {
              content: formatResult(
                await service.flash(keyOf(toolContext), {
                  artifact: data.artifact,
                  path: data.path,
                  offset: data.offset,
                  device: data.device,
                  confirm: data.confirm,
                }),
                config.maxOutputChars,
              ),
            }
          } catch (error) {
            return { content: `hardwire error: ${errorText(error)}` }
          }
        },
      },
      {
        name: "hardwire_monitor",
        description:
          "Read serial output from the active board for a few seconds (default 3 s, max configured), optionally sending a line first or waiting for text with until. Works for headless QEMU/Renode virtual boards and USB boards; in-page boards need the Hardwire page open. Returns lines, found, note and crash diagnosis when available.",
        options: { codemode: true },
        input: {
          type: "object",
          properties: {
            seconds: { type: "number", description: "How long to listen, in seconds" },
            send: { type: "string", description: "Line to send before listening" },
            until: { type: "string", description: "Stop early when the output contains this text" },
            baud: { type: "integer", description: "Serial baud rate for a real board" },
            device: { type: "string", description: "Device override; default is the chat's board" },
          },
          additionalProperties: false,
        },
        execute: async (input: any, toolContext?: ToolContext) => {
          try {
            const data = cleanInput(input)
            return {
              content: formatResult(
                await service.monitor(keyOf(toolContext), {
                  seconds: data.seconds,
                  send: data.send,
                  until: data.until,
                  baud: data.baud,
                  device: data.device,
                }),
                config.maxOutputChars,
              ),
            }
          } catch (error) {
            return { content: `hardwire error: ${errorText(error)}` }
          }
        },
      },
      {
        name: "hardwire_view",
        description:
          "Return a fresh single-use local Hardwire web UI link for the running daemon, to open in an OpenCode browser tab (browser.tabs.open). It shows Hardwire's full page: chats, boards, 3D wiring, Virtual Screen parts and monitor. Authenticates that browser once; the plugin keeps its own session.",
        options: { codemode: true },
        input: { type: "object", properties: {}, additionalProperties: false },
        execute: async () => {
          try {
            return { content: formatResult(await service.browserLink(), config.maxOutputChars) }
          } catch (error) {
            return { content: `hardwire error: ${errorText(error)}` }
          }
        },
      },
      {
        name: "hardwire_virtual",
        description:
          "Inspect or drive the active virtual board (sim:<id>): pins (pin map + live states), logic (logic analyzer), screenshot (virtual screen), reset, simulate (press button, set knob/input, power off) or debug (halt, resume, step, registers, read, write). In-page boards need the Hardwire page open; QEMU boards support serial/registers/memory only.",
        options: { codemode: true },
        input: {
          type: "object",
          properties: {
            action: { type: "string", enum: ["pins", "logic", "screenshot", "reset", "simulate", "debug"], description: "What to do" },
            device: { type: "string", description: "Virtual device override, e.g. sim:esp32-c5" },
            debugAction: { type: "string", enum: ["halt", "resume", "step", "registers", "read", "write"], description: "For action=debug" },
            address: { type: "string", description: "Debug address" },
            count: { type: "integer", description: "Debug read word count" },
            value: { anyOf: [{ type: "string" }, { type: "number" }, { type: "boolean" }], description: "Debug write value, or simulate set value" },
            into: { type: "string", enum: ["app", "bootloader"], description: "Reset target" },
            power: { type: "string", enum: ["off"], description: "Simulate power off" },
            press: { type: "string", description: "Button/display name to press" },
            ms: { type: "integer", description: "Press duration in ms" },
            at: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "Touch coordinates [x,y]" },
            to: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "Touch slide end [x,y]" },
            set: { type: "string", description: "Input name to set, e.g. knob or air.temperature" },
            channels: { type: "array", items: { type: "integer" }, description: "Logic channels" },
            decode: { type: "string", enum: ["i2c", "spi", "uart", "pwm"], description: "Logic decode" },
            window_ms: { type: "integer", description: "Logic window in ms" },
            mode: { type: "integer", description: "Logic mode" },
            baud: { type: "integer", description: "Logic/uart baud" },
          },
          required: ["action"],
          additionalProperties: false,
        },
        execute: async (input: any, toolContext?: ToolContext) => {
          try {
            return { content: formatResult(await service.virtual(keyOf(toolContext), cleanInput(input)), config.maxOutputChars) }
          } catch (error) {
            return { content: `hardwire error: ${errorText(error)}` }
          }
        },
      },
    ]

    const cleanups: Array<() => Promise<void> | void> = []
    let registered = 0
    if (ctx.tool?.transform) {
      const registration = await ctx.tool.transform((editor) => {
        for (const tool of tools) editor.add(tool)
      })
      registered = tools.length
      cleanups.push(async () => {
        await registration.dispose?.()
      })
    }
    if (ctx.skill?.transform) {
      const registration = await ctx.skill.transform((editor) => {
        editor.add({
          id: HARDWIRE_SKILL_ID,
          name: HARDWIRE_SKILL_NAME,
          description: HARDWIRE_SKILL_DESCRIPTION,
          path: HARDWIRE_SKILL_PATH,
          content: HARDWIRE_SKILL_CONTENT,
        })
      })
      cleanups.push(async () => {
        await registration.dispose?.()
      })
    }
    if (typeof ctx.rpc?.register === "function") {
      const rpcRegistration = await ctx.rpc.register(
        {
          id: RPC_ID,
          methods: {
            view: { input: RPC_VIEW_INPUT, output: RPC_VIEW_OUTPUT },
          },
          events: {},
        },
        {
          view: async (input: any) => {
            const data = cleanInput(input)
            if (Object.keys(data).length > 0) throw new Error("view takes no arguments")
            try {
              return await service.browserLink()
            } catch (error) {
              return { note: "Hardwire did not provide a link", error: errorText(error) }
            }
          },
        },
      )
      cleanups.push(async () => {
        await rpcRegistration?.dispose?.()
      })
    }
    let listed = false
    if (typeof ctx.tool?.list === "function") {
      try {
        const rows = await ctx.tool.list()
        listed = Array.isArray(rows) && rows.some((row: any) => row?.name === "hardwire_status")
      } catch {}
    }
    console.error(`[hardwire] active tools=${registered} listed=${listed} managed=on`)
    return async () => {
      for (const cleanup of cleanups.reverse()) {
        try {
          await cleanup()
        } catch {}
      }
      service.dispose()
    }
  },
})
