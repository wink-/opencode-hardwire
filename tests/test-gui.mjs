// GUI plugin harness test for opencode-hardwire.
//
// The mock host is strict: every spec object, service member and context member goes through
// tests/contract.mjs, which accepts only what the targeted OpenCode release declares. The
// browser contract (`Contracts.Use("browser")`) is mocked to the declarations' shape.

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import vm from "node:vm"
import { loadContract } from "./contract.mjs"

const contract = loadContract()
const plain = (value) => JSON.parse(JSON.stringify(value))
const warns = []
const spawned = []

function signal() {
  const listeners = new Set()
  return {
    Connect(cb) {
      listeners.add(cb)
      return {
        Disconnect() {
          listeners.delete(cb)
        },
      }
    },
    Fire(...args) {
      for (const cb of [...listeners]) cb(...args)
    },
  }
}

function loadCommonJS(rel, resolveImport, task) {
  const file = fileURLToPath(new URL(rel, import.meta.url))
  const code = readFileSync(file, "utf8")
  const module = { exports: {} }
  const fn = new vm.Script(`(function (module, exports, require, task, console) {\n${code}\n})`, { filename: file }).runInThisContext()
  fn(module, module.exports, resolveImport, task, {
    log() {},
    warn: (...parts) => warns.push(parts.join(" ")),
    error: (...parts) => warns.push(parts.join(" ")),
  })
  return module.exports
}

const task = {
  spawn(fn) {
    const running = fn()
    if (running && typeof running.then === "function") spawned.push(running)
    return running
  },
  wait() {
    return Promise.resolve(0)
  },
}

function site() {
  const frame = new Error().stack.split("\n").find((line) => /\/gui\/[a-z]+\.js:/.test(line))
  const at = frame && /gui\/[a-z]+\.js:(\d+:\d+)/.exec(frame)
  return at ? `gui/x.js:${at[1]}` : "gui"
}

const sessions = [
  { id: "ses_1", serverId: "remote", directory: "/work/a", title: "First session" },
  { id: "ses_2", serverId: "remote", directory: "/work/b", title: "Second session" },
]

function createContext(options = {}) {
  let routed = options.routed === undefined ? sessions[0] : options.routed
  const routedChanged = signal()
  const browserContractChanged = signal()
  let browserState = options.browserState || "active"
  let attached = options.attached === undefined ? true : options.attached
  let canOpen = options.canOpen === undefined ? true : options.canOpen
  const opens = []
  const fallbackOpens = []
  const closes = []
  const rpcCalls = []
  const toasts = []
  const handles = new Map()
  const store = new Map()
  const storeChanges = signal()
  let handleSeq = 0
  let rpcRespond =
    options.rpcRespond ||
    (() => ({ ok: true, status: 200, json: { output: { url: "http://127.0.0.1:9999/?token=t1", note: "Single-use" } } }))

  function markHandleUnowned(handle) {
    const row = handles.get(handle)
    if (row) row.owned = false
  }

  const browserContract = {
    attached(sessionId) {
      assert.equal(typeof sessionId, "string")
      return attached && routed && routed.id === sessionId
    },
    canOpen(sessionId, url) {
      assert.equal(typeof sessionId, "string")
      assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/\?token=.*#workbench$/)
      return canOpen
    },
    open(sessionId, url) {
      fallbackOpens.push([sessionId, url])
    },
    openFile() {
      throw new Error("the plugin must not call openFile")
    },
    experimental: {
      open(sessionId, url) {
        assert.equal(typeof sessionId, "string")
        assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/\?token=.*#workbench$/)
        const handle = `btab_${++handleSeq}`
        handles.set(handle, { sessionId, url, owned: true, closed: false })
        opens.push([sessionId, url, handle])
        return handle
      },
      close(handle) {
        assert.equal(typeof handle, "string")
        const row = handles.get(handle)
        if (!row || !row.owned) return false
        row.owned = false
        row.closed = true
        closes.push(handle)
        return true
      },
    },
  }

  const browserLive = {
    State: () => browserState,
    Get: () => (browserState === "active" ? browserContract : null),
    Changed: browserContractChanged,
  }

  const services = (name) => {
    if (name === "Contracts") {
      return {
        Use(id) {
          assert.equal(id, "browser")
          return browserLive
        },
      }
    }
    if (name === "Server") {
      return {
        async RpcAsync(rpcId, method, input) {
          rpcCalls.push([rpcId, method, plain(input)])
          return rpcRespond(rpcId, method, input)
        },
      }
    }
    if (name === "Sessions") {
      return {
        Routed: () => routed,
        RoutedChanged: routedChanged,
      }
    }
    if (name === "Store") {
      return {
        SessionValue(storeName, initial) {
          assert.equal(storeName, "ui")
          return {
            Get(sid) {
              return store.has(sid) ? plain(store.get(sid)) : plain(initial)
            },
            Set(sid, value) {
              store.set(sid, plain(value))
              storeChanges.Fire(sid, value)
            },
            Version: () => 1,
            Changed: storeChanges,
          }
        },
      }
    }
    if (name === "Toast") {
      return {
        Error(title, description) {
          toasts.push(["error", title, description])
        },
      }
    }
    throw new Error(`missing service ${name}`)
  }

  const commands = []
  const base = {
    id: "opencode-hardwire",
    CreateSignal() {
      let v = 0
      const s = signal()
      return {
        ...s,
        Version: () => v,
        Fire(...args) {
          v++
          s.Fire(...args)
        },
      }
    },
    GetService(name) {
      return contract.service(name, services(name), site())
    },
    AddCommand(spec) {
      contract.spec("command", spec, site())
      if (spec.slash) contract.spec("slash", spec.slash, site())
      commands.push(spec)
      return { Withdraw() {} }
    },
  }
  return {
    ctx: contract.context(base, "gui/init.js"),
    commands,
    opens,
    fallbackOpens,
    closes,
    rpcCalls,
    toasts,
    store,
    handles,
    markHandleUnowned,
    setRpc(fn) {
      rpcRespond = fn
    },
    setBrowserState(state) {
      browserState = state
      browserContractChanged.Fire(state)
    },
    setAttached(value) {
      attached = value
    },
    setCanOpen(value) {
      canOpen = value
    },
    routeTo(session) {
      routed = session
      routedChanged.Fire(session)
    },
  }
}

const entry = loadCommonJS(
  "../gui/init.js",
  (id) => {
    if (id === "@opencode/plugin") return { defineWindow: (setup) => ({ __setup: setup }) }
    throw new Error(`unexpected require ${id}`)
  },
  task,
)

const flush = async () => {
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setTimeout(resolve, 0))
}
const settle = async () => {
  await flush()
  await Promise.all(spawned.splice(0).map((p) => p.catch(() => {})))
  await flush()
}

// --- registration: nothing opens on its own; the command opens the workbench --------------------
{
  const context = createContext()
  entry.__setup(context.ctx)
  assert.equal(context.commands.length, 1)
  const command = context.commands[0]
  assert.equal(command.id, "open")
  assert.equal(command.requiresSession, true)
  assert.equal(command.bind, undefined)
  assert.deepEqual(command.slash, { name: "hardwire" })
  await settle()
  assert.equal(context.rpcCalls.length, 0, "a loaded session starts nothing")
  assert.equal(context.opens.length, 0)
  context.commands[0].run()
  await settle()
  assert.deepEqual(context.rpcCalls, [["opencode.hardwire", "view", {}]])
  assert.equal(context.opens.length, 1)
  assert.deepEqual(context.opens[0].slice(0, 2), ["ses_1", "http://127.0.0.1:9999/?token=t1#workbench"])
  assert.equal(context.opens[0][2], "btab_1")
  assert.equal(context.fallbackOpens.length, 0)
  assert.deepEqual(context.store.get("ses_1"), { opened: true, handle: "btab_1" })
  assert.equal(context.toasts.length, 0)
}

// --- a restored tab, a routing change and the browser becoming ready open nothing on their own -----
{
  const context = createContext({ routed: null, browserState: "pending" })
  context.store.set("ses_1", { opened: true, handle: "old-btab" })
  entry.__setup(context.ctx)
  await settle()
  context.routeTo(sessions[0])
  await settle()
  context.setBrowserState("active")
  await settle()
  context.routeTo(sessions[1])
  await settle()
  assert.equal(context.rpcCalls.length, 0, "no RPC is made until the command runs")
  assert.equal(context.opens.length, 0, "no tab opens until the command runs")
  assert.equal(context.closes.length, 0, "the restored tab is left alone")
  assert.equal(context.toasts.length, 0)
}

// --- the command opens a fresh tab and closes its own previous handle ---------------------------
{
  const context = createContext()
  entry.__setup(context.ctx)
  await settle()
  assert.equal(context.opens.length, 0)
  context.commands[0].run()
  await settle()
  assert.equal(context.rpcCalls.length, 1)
  assert.equal(context.opens.length, 1)
  assert.deepEqual(context.closes, [], "nothing to close on the first command")
  context.commands[0].run()
  await settle()
  assert.equal(context.rpcCalls.length, 2)
  assert.deepEqual(context.closes, ["btab_1"])
  assert.equal(context.opens.length, 2)
  assert.equal(context.opens[1][2], "btab_2")
  assert.deepEqual(context.store.get("ses_1"), { opened: true, handle: "btab_2" })

  // After user input the experimental handle is revoked; close declines and a new tab opens.
  context.markHandleUnowned("btab_2")
  context.commands[0].run()
  await settle()
  assert.deepEqual(context.closes, ["btab_1"], "the unowned handle is not closed")
  assert.equal(context.opens.length, 3)
  assert.equal(context.opens[2][2], "btab_3")
  assert.deepEqual(context.store.get("ses_1"), { opened: true, handle: "btab_3" })
}

// --- RPC failures show a toast and leave the session unopened; the command retries ---------------
{
  const context = createContext({
    rpcRespond: () => ({ ok: false, status: 400, json: { message: "Hardwire is not running" } }),
  })
  entry.__setup(context.ctx)
  await settle()
  assert.equal(context.toasts.length, 0, "nothing runs on its own")
  context.commands[0].run()
  await settle()
  assert.equal(context.toasts.length, 1)
  assert.equal(context.toasts[0][0], "error")
  assert.equal(context.toasts[0][1], "Hardwire")
  assert.match(context.toasts[0][2], /Hardwire is not running/)
  assert.equal(context.opens.length, 0)
  assert.equal(context.store.has("ses_1"), false)

  context.setRpc(() => ({ ok: true, status: 200, json: { output: { url: "http://127.0.0.1:9999/?token=t2", note: "Single-use" } } }))
  context.commands[0].run()
  await settle()
  assert.equal(context.opens.length, 1)
  assert.equal(context.opens[0][1], "http://127.0.0.1:9999/?token=t2#workbench")
  assert.deepEqual(context.store.get("ses_1"), { opened: true, handle: "btab_1" })
}

{
  const context = createContext({
    rpcRespond: () => ({ ok: true, status: 200, json: { output: { note: "Hardwire did not provide a link", error: "Hardwire exited (code=1)" } } }),
  })
  entry.__setup(context.ctx)
  await settle()
  assert.equal(context.toasts.length, 0, "nothing runs on its own")
  context.commands[0].run()
  await settle()
  assert.equal(context.toasts.length, 1)
  assert.match(context.toasts[0][2], /Hardwire exited \(code=1\)/)
  assert.equal(context.opens.length, 0)
}

// --- browser contract refusals and readiness ------------------------------------------------------
{
  const context = createContext({ canOpen: false })
  entry.__setup(context.ctx)
  await settle()
  assert.equal(context.toasts.length, 0, "nothing runs on its own")
  context.commands[0].run()
  await settle()
  assert.equal(context.toasts.length, 1)
  assert.match(context.toasts[0][2], /cannot be opened/)
  assert.equal(context.opens.length, 0)
}

{
  const context = createContext({ browserState: "pending" })
  entry.__setup(context.ctx)
  await settle()
  context.commands[0].run()
  await settle()
  assert.equal(context.toasts.length, 1)
  assert.match(context.toasts[0][2], /browser is not ready/)
  assert.equal(context.opens.length, 0)
}

{
  const context = createContext({ attached: false })
  entry.__setup(context.ctx)
  await settle()
  assert.equal(context.toasts.length, 0, "nothing runs on its own")
  context.commands[0].run()
  await settle()
  assert.equal(context.toasts.length, 1)
  assert.match(context.toasts[0][2], /session currently on screen/)
  assert.equal(context.opens.length, 0)
}

assert.equal(warns.length, 0, `the plugin warned: ${warns.join("; ")}`)
console.log("GUI tests passed (opencode-hardwire: browser contract, workbench link hash, opt-in open on /hardwire, command, error paths)")
