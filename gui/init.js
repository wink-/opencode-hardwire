// Hardwire: the board workbench in a session's side-panel browser tab.
//
// The plugin opens Hardwire's page in OpenCode's built-in browser pane through the `browser`
// contract (`Contracts.Use("browser")` + `experimental.open`), which is the official route for
// a Desktop plugin to open a tab for the routed session on any server (including a remote one
// whose browser tabs reach the server's loopback through OpenCode's tunnel). The URL is the
// single-use link from the server `opencode-hardwire` plugin's RPC (`opencode.hardwire/view`)
// plus the `#workbench` fragment. The server plugin starts Hardwire on its fixed port and hands
// out the link; the patched Hardwire page reads `#workbench` and adopts a stylesheet that hides
// its own agents rail, chat, composer and narrow-screen switcher, leaving only the workbench
// (3D Wiring, Virtual Screen, Build Guide, Hardware Explorer, serial monitor). OpenCode keeps
// its own composer at the bottom of the session.
//
// The tab is opened once per session: a session store flag records that this plugin has
// opened it, so starting Desktop again does not add another tab while the saved browser tab is
// restored by the layout. The `/hardwire` command (palette or slash) opens a fresh workbench
// tab on demand, closing its previous own tab first when that tab still belongs to it.
//
// CommonJS, because OpenCode's Rune GUI plugin host loads gui/*.js as Psychoscript/CommonJS.

"use strict"

const plugin = require("@opencode/plugin")

const RPC_ID = "opencode.hardwire"
const RPC_METHOD = "view"
const STORE = "ui"
const WORKBENCH_HASH = "#workbench"

function rpcOutput(res) {
  if (!res || !res.json || typeof res.json !== "object") return null
  const json = res.json
  if (json.output && typeof json.output === "object") return json.output
  if (json.data && typeof json.data === "object") {
    if (json.data.output && typeof json.data.output === "object") return json.data.output
    return json.data
  }
  return null
}

function failureOf(res) {
  if (!res) return "No answer from OpenCode"
  if (res.error) return String(res.error)
  const json = res.json
  if (json && typeof json === "object") {
    const message = json.message || (json.data && json.data.message) || json.error
    if (message) return String(message)
  }
  if (res.text) return String(res.text).slice(0, 300)
  return `OpenCode answered HTTP ${res.status}`
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

function workbenchLink(url) {
  const text = String(url || "")
  if (!text) return ""
  if (text.indexOf("#") >= 0) return text
  return text + WORKBENCH_HASH
}

module.exports = plugin.defineWindow((ctx) => {
  const Contracts = ctx.GetService("Contracts")
  const Server = ctx.GetService("Server")
  const Sessions = ctx.GetService("Sessions")
  const Store = ctx.GetService("Store")
  const Toast = ctx.GetService("Toast")

  const browser = Contracts.Use("browser")
  const uiState = Store.SessionValue(STORE, { opened: false, handle: "" })

  let connecting = false
  let autoTried = false
  let lastError = ""

  function routed() {
    return Sessions.Routed()
  }

  function sessionUi(sessionId) {
    const value = uiState.Get(sessionId)
    if (value && typeof value === "object") {
      return { opened: value.opened === true, handle: typeof value.handle === "string" ? value.handle : "" }
    }
    return { opened: false, handle: "" }
  }

  function saveSessionUi(sessionId, value) {
    uiState.Set(sessionId, { opened: value.opened === true, handle: typeof value.handle === "string" ? value.handle : "" })
  }

  function browserApi() {
    try {
      if (browser.State() !== "active") return null
      const api = browser.Get()
      return api && typeof api === "object" ? api : null
    } catch (error) {
      return null
    }
  }

  function toastError(message) {
    if (!message || message === lastError) return
    lastError = message
    try {
      Toast.Error("Hardwire", message)
    } catch (error) {}
  }

  function closeOwnedTab(api, sessionId, handle) {
    if (!handle) return
    try {
      if (api.experimental && typeof api.experimental.close === "function") api.experimental.close(handle)
    } catch (error) {}
  }

  async function ensure(options) {
    const force = !!(options && options.force)
    if (connecting) return
    connecting = true
    try {
      const session = routed()
      if (!session) return
      const res = await Server.RpcAsync(RPC_ID, RPC_METHOD, {})
      if (!res || !res.ok) throw new Error(failureOf(res))
      const out = rpcOutput(res)
      if (!out || typeof out.url !== "string" || !out.url) {
        throw new Error((out && out.error) || "Hardwire did not return a browser link.")
      }
      const link = workbenchLink(out.url)
      const current = sessionUi(session.id)
      // Auto-open once per session. Later starts of Desktop rely on the saved browser tab,
      // which keeps working on the fixed port with Hardwire's persisted cookie; the RPC call
      // above has already started Hardwire for it.
      if (!force && current.opened) return

      const api = browserApi()
      if (!api) {
        if (force) throw new Error("The OpenCode browser is not ready yet.")
        return
      }
      if (typeof api.attached === "function" && !api.attached(session.id)) {
        throw new Error("Open the Hardwire workbench in the session currently on screen.")
      }
      if (typeof api.canOpen === "function" && !api.canOpen(session.id, link)) {
        throw new Error("The Hardwire page cannot be opened in this session's browser tab.")
      }

      if (force) closeOwnedTab(api, session.id, current.handle)
      let handle = ""
      if (api.experimental && typeof api.experimental.open === "function") {
        handle = String(api.experimental.open(session.id, link) || "")
      } else {
        api.open(session.id, link)
      }
      saveSessionUi(session.id, { opened: true, handle })
      lastError = ""
    } catch (error) {
      toastError(messageOf(error))
    } finally {
      connecting = false
    }
  }

  ctx.AddCommand({
    id: "open",
    title: "Hardwire: open the workbench tab",
    description: "Open the Hardwire board workbench in the session side-panel browser tab, with OpenCode's composer below the chat",
    keywords: "hardwire board wiring virtual screen arduino esp32 workbench",
    group: "View",
    section: "session",
    requiresSession: true,
    slash: { name: "hardwire" },
    run() {
      task.spawn(() => ensure({ force: true }))
    },
  })

  // Try once when the window, the browser contract and a routed session are all ready. If the
  // session is not routed yet or the browser plugin is still starting, each signal calls back.
  function tryAuto() {
    if (autoTried) return
    if (!routed()) return
    if (!browserApi()) return
    autoTried = true
    task.spawn(() => ensure({ force: false }))
  }

  browser.Changed.Connect(tryAuto)
  Sessions.RoutedChanged.Connect(tryAuto)
  tryAuto()
})
