import { spawn, type ChildProcess } from "node:child_process"
import path from "node:path"

/** Options accepted from OpenCode config; unknown keys fail closed at load. */
export type HardwireOptions = {
  /** Command that starts Hardwire (string or argv array). Default `["hardwire"]`. */
  command?: string | string[]
  /** Working directory for the Hardwire process (for `python3 -m hardwire` in a checkout). */
  cwd?: string
  /** Hardwire data directory passed as `--data`; omitted lets Hardwire use its default `~/.hardwire`. */
  dataDir?: string
  /** Fixed loopback port for Hardwire; omitted lets Hardwire choose a free port. */
  port?: number
  /** Directory holding Hardwire's built-in skill files (hardwire/skills); omitted finds it from cwd or the Hardwire command. */
  skillsDir?: string
  /** Hardwire agent id used when creating chats (no prompt is ever sent). Default `openai`. */
  agent?: string
  /** Extra environment variables for the Hardwire child process (for example PATH with qemu/arduino-cli). */
  env?: Record<string, string>
  startTimeoutMs?: number
  httpTimeoutMs?: number
  jobTimeoutMs?: number
  defaultMonitorSeconds?: number
  maxMonitorSeconds?: number
  maxOutputChars?: number
}

export type HardwireConfig = {
  command: string[]
  cwd?: string
  dataDir?: string
  port?: number
  skillsDir?: string
  agent: string
  env: Record<string, string>
  startTimeoutMs: number
  httpTimeoutMs: number
  jobTimeoutMs: number
  defaultMonitorSeconds: number
  maxMonitorSeconds: number
  maxOutputChars: number
}

export type BoardRow = {
  id: string
  name: string
  chip?: string
  vendor?: string
  arch?: string
  cpu?: string
  flash_kb?: number
  ram_kb?: number
  sim?: { runner: string; available: boolean }
}

export type HardwireToolRow = { name: string; version?: string; path?: string | null; get?: string }

export type HardwireState = {
  version?: string
  sessions?: Array<Record<string, any>>
  agents?: Array<Record<string, any>>
  boards?: BoardRow[]
  devices?: Array<Record<string, any>>
  tools?: HardwireToolRow[]
  jobs?: Array<Record<string, any>>
}

export type ActiveChat = {
  chatID: string
  folder: string
  target: string
  boardID?: string
  boardName?: string
}

export class HardwireError extends Error {
  code: string
  status?: number
  problems?: unknown
  get?: unknown
  constructor(code: string, message: string, status?: number, extra?: { problems?: unknown; get?: unknown }) {
    super(message)
    this.name = "HardwireError"
    this.code = code
    this.status = status
    if (extra?.problems !== undefined) this.problems = extra.problems
    if (extra?.get !== undefined) this.get = extra.get
  }
}

const OPTION_KEYS = new Set([
  "command",
  "cwd",
  "dataDir",
  "port",
  "skillsDir",
  "agent",
  "env",
  "startTimeoutMs",
  "httpTimeoutMs",
  "jobTimeoutMs",
  "defaultMonitorSeconds",
  "maxMonitorSeconds",
  "maxOutputChars",
])

function positiveInt(value: unknown, name: string, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer from ${min} to ${max}`)
  }
  return value
}

function nonEmpty(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${name} must be a non-empty string`)
  return value
}

function parseCommand(raw: unknown): string[] {
  if (raw === undefined) return ["hardwire"]
  if (typeof raw === "string") {
    const value = raw.trim()
    if (!value) throw new Error("command must be a non-empty string or an array of non-empty strings")
    return [value]
  }
  if (!Array.isArray(raw) || raw.length === 0 || raw.some((part) => typeof part !== "string" || part === "")) {
    throw new Error("command must be a non-empty string or an array of non-empty strings")
  }
  return [...(raw as string[])]
}

export function normalizeOptions(raw: unknown): HardwireConfig {
  if (raw === undefined || raw === null) raw = {}
  if (typeof raw !== "object" || Array.isArray(raw)) throw new Error("options must be an object")
  const opts = raw as Record<string, unknown>
  for (const key of Object.keys(opts)) if (!OPTION_KEYS.has(key)) throw new Error(`unknown option ${JSON.stringify(key)}`)

  const command = parseCommand(opts.command)
  const cwd = opts.cwd === undefined ? undefined : nonEmpty(opts.cwd, "cwd")
  const dataDir = opts.dataDir === undefined ? undefined : nonEmpty(opts.dataDir, "dataDir")
  const port =
    opts.port === undefined
      ? undefined
      : positiveInt(opts.port, "port", 0, 1, 65535)
  const skillsDir = opts.skillsDir === undefined ? undefined : path.resolve(nonEmpty(opts.skillsDir, "skillsDir"))
  const agent = opts.agent === undefined ? "openai" : nonEmpty(opts.agent, "agent")
  if (/\s/.test(agent)) throw new Error("agent must not contain whitespace")
  let env: Record<string, string> = {}
  if (opts.env !== undefined) {
    if (typeof opts.env !== "object" || opts.env === null || Array.isArray(opts.env)) throw new Error("env must be an object of string values")
    for (const [key, value] of Object.entries(opts.env as Record<string, unknown>)) {
      if (typeof value !== "string") throw new Error(`env.${key} must be a string`)
      env[key] = value
    }
  }

  const startTimeoutMs = positiveInt(opts.startTimeoutMs, "startTimeoutMs", 20_000, 1000, 120_000)
  const httpTimeoutMs = positiveInt(opts.httpTimeoutMs, "httpTimeoutMs", 70_000, 1000, 300_000)
  const jobTimeoutMs = positiveInt(opts.jobTimeoutMs, "jobTimeoutMs", 300_000, 1000, 3_600_000)
  const maxMonitorSeconds = positiveInt(opts.maxMonitorSeconds, "maxMonitorSeconds", 20, 1, 60)
  const defaultMonitorSeconds = positiveInt(opts.defaultMonitorSeconds, "defaultMonitorSeconds", 3, 1, maxMonitorSeconds)
  const maxOutputChars = positiveInt(opts.maxOutputChars, "maxOutputChars", 40_000, 500, 200_000)

  return { command, cwd: cwd === undefined ? undefined : path.resolve(cwd), dataDir, port, skillsDir, agent, env, startTimeoutMs, httpTimeoutMs, jobTimeoutMs, defaultMonitorSeconds, maxMonitorSeconds, maxOutputChars }
}

export function sanitizeError(text: unknown): string {
  return String(text ?? "")
    .replace(/(token=)[A-Za-z0-9_-]+/g, "$1***")
    .replace(/\s+/g, " ")
    .trim()
}

export function errorText(error: unknown): string {
  if (error instanceof HardwireError) {
    const bits = [`${error.code}: ${error.message}`]
    if (error.get) bits.push(`install: ${typeof error.get === "string" ? error.get : JSON.stringify(error.get)}`)
    if (error.problems) bits.push(`details: ${JSON.stringify(error.problems).slice(0, 1200)}`)
    return bits.join(" | ")
  }
  if (error instanceof Error) return sanitizeError(error.message)
  return sanitizeError(error)
}

export function truncateText(text: string, limit: number): string {
  if (text.length <= limit) return text
  return `${text.slice(0, Math.max(0, limit))}\n[truncated ${text.length - limit} chars]`
}

export function formatResult(result: unknown, maxChars: number): string {
  let text: string
  try {
    text = JSON.stringify(result, null, 2) ?? "null"
  } catch {
    text = String(result)
  }
  return truncateText(text, maxChars)
}

export function findBoard(state: HardwireState, query: string): BoardRow | undefined {
  const wanted = query.trim().toLowerCase()
  if (!wanted) return undefined
  const board = (state.boards ?? []).find((item) => item.id.toLowerCase() === wanted || item.name.toLowerCase() === wanted)
  return board
}

export function boardSummary(board: Record<string, any>): Record<string, any> {
  return {
    id: board.id,
    name: board.name,
    chip: board.chip,
    vendor: board.vendor,
    arch: board.arch,
    cpu: board.cpu,
    flash_kb: board.flash_kb,
    ram_kb: board.ram_kb,
    pins: board.pins,
    facts: Array.isArray(board.facts) ? board.facts.slice(0, 8) : undefined,
    traps: Array.isArray(board.traps) ? board.traps.slice(0, 10) : undefined,
    build: board.build,
    flash: Array.isArray(board.flash) ? board.flash.map((how: any) => how.with ?? how) : undefined,
    sim: board.sim,
  }
}

type ActiveRow = ActiveChat

export type ServiceDeps = {
  fetch?: typeof fetch
  spawn?: typeof spawn
  env?: Record<string, string | undefined>
  log?: (message: string) => void
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

type PendingStart = {
  child: ChildProcess
  stdout: string
  stderr: string
  timer: any
  settled: boolean
  resolve: () => void
  reject: (error: Error) => void
}

const LINK_RE = /(?:Open|Another browser):\s+(http:\/\/127\.0\.0\.1:(\d+)\/\?token=([A-Za-z0-9_-]+))/

export class HardwireService {
  readonly config: HardwireConfig
  private readonly deps: ServiceDeps
  private readonly fetchImpl: typeof fetch
  private readonly spawnImpl: typeof spawn
  private readonly log: (message: string) => void
  private readonly sleep: (ms: number) => Promise<void>
  private child: ChildProcess | undefined
  private baseUrl: string | undefined
  private cookie: string | undefined
  private latestLink: string | undefined
  private consumedLink: string | undefined
  private starting: Promise<void> | undefined
  private disposed = false
  private active = new Map<string, ActiveRow>()
  private stderrTail = ""
  private notifiedToken = false

  constructor(config: HardwireConfig, deps: ServiceDeps = {}) {
    this.config = config
    this.deps = deps
    this.fetchImpl = deps.fetch ?? fetch
    this.spawnImpl = deps.spawn ?? spawn
    this.log = deps.log ?? (() => {})
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  }

  logLine(message: string): void {
    this.log(`[hardwire] ${sanitizeError(message)}`)
  }

  async ensure(): Promise<void> {
    if (this.disposed) throw new HardwireError("disposed", "Hardwire plugin is disposed")
    if (this.baseUrl && this.cookie && this.child && this.child.exitCode === null) return
    if (!this.starting) {
      this.starting = this.startDaemon().finally(() => {
        this.starting = undefined
      })
    }
    await this.starting
  }

  private startDaemon(): Promise<void> {
    const { command, cwd, dataDir, port, env, startTimeoutMs } = this.config
    const argv = [...command, "--no-open"]
    if (port !== undefined) argv.push("--port", String(port))
    if (dataDir !== undefined) argv.push("--data", dataDir)
    this.baseUrl = undefined
    this.cookie = undefined
    this.stderrTail = ""

    return new Promise<void>((resolve, reject) => {
      let child: ChildProcess
      try {
        child = this.spawnImpl(argv[0], argv.slice(1), {
          cwd,
          env: { ...(this.deps.env ?? process.env), ...env },
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        })
      } catch (error) {
        reject(new HardwireError("spawn_failed", `Could not start Hardwire (${command[0]}): ${error instanceof Error ? error.message : String(error)}`))
        return
      }
      this.child = child
      const state: PendingStart = {
        child,
        stdout: "",
        stderr: "",
        timer: undefined,
        settled: false,
        resolve: () => {},
        reject: () => {},
      }
      let exchanging = false
      const finish = (error?: Error) => {
        if (state.settled) return
        state.settled = true
        if (state.timer) clearTimeout(state.timer)
        if (error) {
          try {
            child.kill("SIGTERM")
          } catch {}
          reject(error)
        } else {
          resolve()
        }
      }
      state.resolve = () => finish()
      state.reject = (error) => finish(error)
      state.timer = setTimeout(() => {
        const tail = sanitizeError(state.stderr || state.stdout).slice(-500)
        state.reject(new HardwireError("start_timeout", `Hardwire did not print its local link within ${startTimeoutMs} ms${tail ? `: ${tail}` : ""}`))
      }, startTimeoutMs)

      const consume = (chunk: Buffer | string, which: "stdout" | "stderr") => {
        const text = chunk.toString()
        if (which === "stdout") state.stdout += text
        else state.stderr += text
        const all = state.stdout + "\n" + state.stderr
        // Hardwire prints a fresh single-use browser link each time a token is exchanged. Keep the newest one
        // in memory so hardwire_view can hand it to an OpenCode browser tab; never log it.
        for (const another of all.matchAll(/Another browser:\s+(http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+)/g)) {
          this.latestLink = another[1]
          this.notifiedToken = true
        }
        if (!state.settled) {
          if (!exchanging) {
            const match = LINK_RE.exec(all)
            if (match) {
              exchanging = true
              this.latestLink = match[1]
              void this.exchangeToken(match[1]).then(
                () => state.resolve(),
                (error) => state.reject(error instanceof Error ? error : new HardwireError("auth_failed", String(error))),
              )
            }
          }
        }
      }
      child.stdout?.on("data", (chunk) => consume(chunk, "stdout"))
      child.stderr?.on("data", (chunk) => consume(chunk, "stderr"))
      child.on("error", (error: any) => {
        const code = error?.code === "ENOENT" ? "command_not_found" : "spawn_failed"
        const hint =
          code === "command_not_found"
            ? ` (install Hardwire or set options.command, e.g. ["python3","-m","hardwire"] with options.cwd set to a Hardwire checkout)`
            : ""
        state.reject(new HardwireError(code, `Could not start Hardwire: ${error?.message ?? String(error)}${hint}`))
      })
      child.on("exit", (code, signal) => {
        if (this.child === child) {
          this.child = undefined
          this.baseUrl = undefined
          this.cookie = undefined
          this.active.clear()
        }
        const tail = sanitizeError(state.stderr || state.stdout).slice(-500)
        const message = `Hardwire exited (code=${code ?? "null"}${signal ? `, signal=${signal}` : ""})${tail ? `: ${tail}` : ""}`
        if (!state.settled) state.reject(new HardwireError("exited", message))
        else this.logLine(`server exited code=${code ?? "none"}${signal ? ` signal=${signal}` : ""}`)
      })
    })
  }

  private async exchangeToken(link: string): Promise<void> {
    this.consumedLink = link
    const res = await this.fetchImpl(link, { method: "GET", redirect: "manual" })
    // Hardwire answers the token link with 303 and Set-Cookie. Consume the body if any.
    if (res.status !== 303 && res.status !== 302 && res.status !== 200) {
      throw new HardwireError("auth_failed", `Hardwire token link answered HTTP ${res.status}`, res.status)
    }
    const setCookie = res.headers.get("set-cookie") ?? ""
    const match = /(hardwire_\d+=[^;,\s]+)/.exec(setCookie)
    if (!match) throw new HardwireError("auth_failed", "Hardwire token link did not set an access cookie")
    this.cookie = match[1]
    this.baseUrl = new URL(link).origin
    this.logLine(`server started port=${new URL(link).port}`)
  }

  private async request(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", apiPath: string, body?: unknown): Promise<any> {
    await this.ensure()
    if (!this.baseUrl || !this.cookie) throw new HardwireError("not_connected", "Hardwire is not connected")
    const headers: Record<string, string> = { Cookie: this.cookie, Accept: "application/json" }
    if (method !== "GET") {
      headers.Origin = this.baseUrl
      headers["Content-Type"] = "application/json"
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.config.httpTimeoutMs)
    let res: Response
    try {
      res = await this.fetchImpl(this.baseUrl + apiPath, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      })
    } catch (error) {
      if (controller.signal.aborted) throw new HardwireError("http_timeout", `Hardwire ${method} ${apiPath} timed out after ${this.config.httpTimeoutMs} ms`)
      throw new HardwireError("connection_failed", `Hardwire ${method} ${apiPath} failed: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      clearTimeout(timer)
    }
    const raw = await res.text()
    let parsed: any = null
    try {
      parsed = raw ? JSON.parse(raw) : null
    } catch {
      parsed = null
    }
    if (!res.ok) {
      const err = parsed && typeof parsed === "object" && parsed.error && typeof parsed.error === "object" ? parsed.error : parsed
      if (err && typeof err === "object" && typeof err.message === "string") {
        throw new HardwireError(String(err.code ?? "error"), err.message, res.status, { problems: err.problems, get: err.get })
      }
      throw new HardwireError("http_error", `Hardwire ${method} ${apiPath} answered HTTP ${res.status}: ${sanitizeError(raw).slice(0, 300)}`, res.status)
    }
    return parsed
  }

  async state(): Promise<HardwireState> {
    const result = await this.request("GET", "/api/state")
    return (result ?? {}) as HardwireState
  }

  async board(id: string): Promise<Record<string, any>> {
    return this.request("GET", `/api/boards/${encodeURIComponent(id)}`)
  }

  async serve(): Promise<{ baseUrl: string; latestLink?: string }> {
    await this.ensure()
    return { baseUrl: this.baseUrl!, latestLink: this.latestLink }
  }

  /** A fresh single-use Hardwire UI link for another browser (Hardwire's own page in an OpenCode browser tab). */
  async browserLink(waitMs = 2500): Promise<{ url: string; note: string }> {
    await this.ensure()
    const end = Date.now() + waitMs
    while ((!this.latestLink || this.latestLink === this.consumedLink) && Date.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    if (!this.latestLink || this.latestLink === this.consumedLink) {
      throw new HardwireError("no_browser_link", "Hardwire did not print a new one-time browser link; restart Hardwire or the plugin")
    }
    return {
      url: this.latestLink,
      note: "Single-use local Hardwire UI link: open it in a browser tab (for example browser.tabs.open). It authenticates that browser once and does not affect the plugin's API session.",
    }
  }

  private async runVerb(chatID: string, name: string, args: Record<string, unknown>): Promise<any> {
    const started = await this.request("POST", "/api/run", { session: chatID, name, arguments: args })
    let current = started
    const deadline = (this.deps.now ?? Date.now)() + this.config.jobTimeoutMs
    while (current && current.state === "running") {
      if ((this.deps.now ?? Date.now)() > deadline) {
        const job = current.job ? ` job=${current.job}` : ""
        throw new HardwireError("job_timeout", `Hardwire ${name} did not finish within ${this.config.jobTimeoutMs} ms${job}`)
      }
      await this.sleep(250)
      current = await this.request("POST", "/api/run", { session: chatID, name: "wait", arguments: { job: current.job } })
    }
    if (!current) throw new HardwireError("bad_response", `Hardwire ${name} returned no result`)
    if (current.state === "failed" || current.state === "cancelled") {
      const err = current.error && typeof current.error === "object" ? current.error : { code: current.state, message: `Hardwire ${name} ${current.state}` }
      throw new HardwireError(String(err.code ?? current.state), String(err.message ?? `Hardwire ${name} ${current.state}`), undefined, { problems: err.problems, get: err.get })
    }
    return current.result ?? {}
  }

  activeFor(sessionKey: string): ActiveRow | undefined {
    return this.active.get(sessionKey)
  }

  private requireActive(sessionKey: string): ActiveRow {
    const active = this.active.get(sessionKey)
    if (!active) throw new HardwireError("no_chat", "No Hardwire chat is open for this OpenCode session; call hardwire_open first with a board (for example esp32-c5 for headless QEMU, or uno with a Hardwire page open)")
    return active
  }

  private readyVirtualBoards(state: HardwireState): string[] {
    return (state.boards ?? []).filter((board) => board.sim?.available).map((board) => board.id)
  }

  async status(sessionKey: string): Promise<Record<string, any>> {
    const state = await this.state()
    const tools = state.tools ?? []
    const installed = tools.filter((tool) => tool.path).map((tool) => `${tool.name}${tool.version ? ` ${tool.version}` : ""}`)
    const missing = tools.filter((tool) => !tool.path).map((tool) => ({ name: tool.name, get: tool.get }))
    const boards = state.boards ?? []
    const ready = boards.filter((board) => board.sim?.available).map((board) => board.id)
    const unavailable = boards.filter((board) => board.sim && !board.sim.available).map((board) => ({ id: board.id, runner: board.sim?.runner }))
    const active = this.active.get(sessionKey)
    return {
      hardwire: state.version ?? "unknown",
      connected: true,
      activeChat: active ? { chat: active.chatID, folder: active.folder, target: active.target, board: active.boardName } : null,
      tools: { installed, missing },
      boards: { virtualReady: ready, virtualUnavailable: unavailable, count: boards.length },
      usbDevices: (state.devices ?? []).map((device: any) => ({ id: device.id, board: device.board ?? null, mode: device.mode, port: device.port ?? null })),
      sessions: (state.sessions ?? []).length,
    }
  }

  async open(sessionKey: string, input: { folder: string; board?: string; device?: string; title?: string }): Promise<Record<string, any>> {
    const state = await this.state()
    const folder = path.resolve(input.folder)
    const agents = state.agents ?? []
    if (!agents.some((agent: any) => agent.id === this.config.agent)) {
      throw new HardwireError("agent_missing", `Hardwire has no agent ${JSON.stringify(this.config.agent)}; set options.agent to one of: ${agents.map((a: any) => a.id).join(", ")}`)
    }
    let target: string | undefined
    let boardID: string | undefined
    let boardName: string | undefined
    if (input.device !== undefined) {
      const device = (state.devices ?? []).find((item: any) => item.id === input.device)
      if (!device) throw new HardwireError("not_found", `No USB device ${JSON.stringify(input.device)} is listed by Hardwire; run hardwire_status`)
      target = input.device
      boardID = typeof device.board === "string" ? device.board : undefined
    } else if (input.board !== undefined) {
      const wanted = input.board.replace(/^sim:/, "")
      const row = findBoard(state, wanted)
      if (!row) {
        throw new HardwireError("board_unknown", `Unknown board ${JSON.stringify(input.board)}. Virtual boards ready now: ${this.readyVirtualBoards(state).join(", ") || "(none)"}`)
      }
      if (!row.sim) throw new HardwireError("no_virtual", `${row.name} has no virtual board; virtual boards ready: ${this.readyVirtualBoards(state).join(", ") || "(none)"}`)
      if (!row.sim.available) {
        const tool = row.sim.runner === "renode" ? "Renode" : "Espressif QEMU"
        throw new HardwireError("runner_missing", `${row.name} runs on the virtual board only with ${tool}, which Hardwire reports unavailable`, undefined, {
          get: `Install ${tool} and make it available on Hardwire's PATH, then retry hardwire_open`,
        })
      }
      boardID = row.id
      boardName = row.name
      target = `sim:${row.id}`
    } else {
      const active = this.active.get(sessionKey)
      if (!active) throw new HardwireError("board_required", "Choose a board: virtual boards ready now are " + (this.readyVirtualBoards(state).join(", ") || "(none); see hardwire_status for USB devices)"))
      return { chat: active.chatID, folder: active.folder, target: active.target, board: active.boardName, created: false }
    }

    const sessions = (state.sessions ?? []) as Array<Record<string, any>>
    let session = sessions
      .filter((item) => item && item.cwd === folder && item.target === target && !item.archived)
      .sort((a, b) => Number(b.updated_at ?? 0) - Number(a.updated_at ?? 0))[0]
    let created = false
    if (!session) {
      const title = input.title?.trim() || `OpenCode ${boardName ?? target}`
      session = await this.request("POST", "/api/sessions", { cwd: folder, agent: this.config.agent, target, title })
      if (!session || typeof session.id !== "string") throw new HardwireError("bad_response", "Hardwire did not return a chat id")
      created = true
    }
    const row: ActiveRow = { chatID: session.id, folder, target, boardID, boardName }
    this.active.set(sessionKey, row)
    let board: Record<string, any> | undefined
    if (boardID) {
      try {
        board = await this.board(boardID)
        row.boardName = board.name ?? boardName
      } catch {
        board = undefined
      }
    }
    return {
      chat: row.chatID,
      folder: row.folder,
      target: row.target,
      board: board ? boardSummary(board) : row.boardName,
      created,
    }
  }

  private chatAndDevice(sessionKey: string, device?: string): { active: ActiveRow; device: string } {
    const active = this.requireActive(sessionKey)
    const picked = device ?? active.target
    if (!picked) throw new HardwireError("which_device", "No device chosen; open a board with hardwire_open")
    return { active, device: picked }
  }

  async build(sessionKey: string, input: { path?: string; framework?: string } = {}): Promise<any> {
    const active = this.requireActive(sessionKey)
    const args: Record<string, unknown> = { path: input.path?.trim() || "." }
    if (input.framework !== undefined) args.framework = input.framework
    return this.runVerb(active.chatID, "build", args)
  }

  async flash(sessionKey: string, input: { artifact?: string; path?: string; offset?: string; device?: string; confirm?: boolean }): Promise<any> {
    const { active, device } = this.chatAndDevice(sessionKey, input.device)
    if (!device.startsWith("sim:") && input.confirm !== true) {
      throw new HardwireError("confirm_required", `Flashing the real board ${device} requires confirm: true; virtual boards (sim:<id>) need no confirmation`)
    }
    const args: Record<string, unknown> = { device }
    if (input.artifact !== undefined) args.artifact = input.artifact
    if (input.path !== undefined) args.path = input.path
    if (input.offset !== undefined) args.offset = input.offset
    return this.runVerb(active.chatID, "flash", args)
  }

  async monitor(sessionKey: string, input: { seconds?: number; send?: string; until?: string; baud?: number; device?: string } = {}): Promise<any> {
    const { active, device } = this.chatAndDevice(sessionKey, input.device)
    const seconds = input.seconds === undefined ? this.config.defaultMonitorSeconds : input.seconds
    if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0 || seconds > this.config.maxMonitorSeconds) {
      throw new HardwireError("invalid_arguments", `seconds must be a number greater than 0 and at most ${this.config.maxMonitorSeconds}`)
    }
    const args: Record<string, unknown> = { device, seconds }
    if (input.send !== undefined) args.send = input.send
    if (input.until !== undefined) args.until = input.until
    if (input.baud !== undefined) args.baud = input.baud
    return this.runVerb(active.chatID, "monitor", args)
  }

  async virtual(sessionKey: string, input: Record<string, any>): Promise<any> {
    const { active, device } = this.chatAndDevice(sessionKey, input.device)
    if (!device.startsWith("sim:")) throw new HardwireError("not_virtual", `hardwire_virtual works on virtual boards (sim:<id>), not ${device}`)
    const args: Record<string, unknown> = { device }
    const action = input.action
    let verb: string
    switch (action) {
      case "pins":
        verb = "pins"
        break
      case "logic":
        verb = "logic"
        for (const key of ["channels", "decode", "window_ms", "mode", "baud"]) if (input[key] !== undefined) args[key] = input[key]
        break
      case "screenshot":
        verb = "screenshot"
        break
      case "reset":
        verb = "reset"
        if (input.into !== undefined) args.into = input.into
        break
      case "simulate":
        verb = "simulate"
        for (const key of ["power", "press", "ms", "at", "to", "set", "value"]) if (input[key] !== undefined) args[key] = input[key]
        break
      case "debug":
        verb = "debug"
        if (typeof input.debugAction !== "string" || !input.debugAction) throw new HardwireError("invalid_arguments", "hardwire_virtual action=debug needs debugAction (halt, resume, step, registers, read, write)")
        args.action = input.debugAction
        for (const key of ["address", "count", "value"]) if (input[key] !== undefined) args[key] = input[key]
        break
      default:
        throw new HardwireError("invalid_arguments", "action must be one of: pins, logic, screenshot, reset, simulate, debug")
    }
    return this.runVerb(active.chatID, verb, args)
  }

  dispose(): void {
    this.disposed = true
    this.baseUrl = undefined
    this.cookie = undefined
    this.active.clear()
    const child = this.child
    this.child = undefined
    if (child && child.exitCode === null) {
      try {
        child.kill("SIGTERM")
      } catch {}
    }
  }
}

export function createService(config: HardwireConfig, deps: ServiceDeps = {}): HardwireService {
  return new HardwireService(config, deps)
}
