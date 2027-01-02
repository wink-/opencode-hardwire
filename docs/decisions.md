---
type: Decision
title: "opencode-hardwire decisions"
description: "Why the plugin wraps Hardwire's local HTTP API instead of porting Hardwire or wrapping its agent."
tags: [decision, opencode, plugin, hardwire]
status: stable
---

# Decisions

## D1 — Wrap Hardwire's local HTTP API, do not port it

**Context:** Hardwire is a Python local web app with a rich board layer (board cards, build adapters, flashing, virtual boards, logic analyzer, screenshots, debug) and its own per-chat MCP (`find`/`run`). Porting it to TypeScript or reimplementing board emulators would duplicate a fast-moving alpha.

**Decision:** `opencode-hardwire` is a thin OpenCode V2 server plugin that spawns `hardwire --no-open` and calls its loopback `/api/*` endpoints. Hardwire remains the single source of truth for board facts, build/flash behavior and simulators.

**Consequences:** The plugin depends on Hardwire's HTTP API (alpha, 1.1.19, 1.1.22, 1.1.28, 1.2.0, 1.2.1 and 1.4.1 verified). Upgrading Hardwire may require updating request/response assumptions; tests use a fake server and live evidence pins 1.1.19.

## D2 — OpenCode is the agent; do not wrap Hardwire's agent loop

**Context:** Hardwire has its own ACP agent loop for chats and MCP tools for its agents. OpenCode already provides the agent, sessions, approvals and plugins.

**Decision:** The plugin creates Hardwire chats with an existing agent id (default `openai`) solely to satisfy Hardwire's chat-scoped API; it never sends a prompt and never starts Hardwire's agent program. Tools are the explicit OpenCode verbs (`status`, `open`, `build`, `flash`, `monitor`, `virtual`).

## D3 — Managed loopback daemon with token/cookie auth

**Context:** Hardwire prints a one-time `/?token=...` link, rotates the token on exchange, sets an HttpOnly cookie, and requires `Origin` on non-GET requests. Credentials belong nowhere near logs or model context.

**Decision:** The plugin owns the child process, parses the link from stdout/stderr immediately, exchanges it for the cookie in memory, and sends cookie + loopback Origin on requests. It logs only reason codes/port, redacts `token=` in errors, and exposes no token to tools. Dispose kills the child.

**Consequences:** A separately started Hardwire is not adopted (token is not retrievable). One daemon per plugin instance; rotating tokens after "Another browser" does not affect the existing cookie.

## D4 — Headless boards are QEMU/Renode; in-page boards need a browser

**Context:** Hardwire's in-page engines (Uno/Pico/ESP32/S3/C3/C6) run inside an open browser page (`no_page` refusal otherwise). QEMU headless boards run `sim:esp32-c5/c61/h2/p4` without a browser; Renode covers STM32F4. QEMU has no LED/pins/screen, only serial/registers.

**Decision:** Do not bundle or drive a browser in the plugin. Document the split, surface Hardwire's `no_page` error cleanly, and rely on `hardwire_status` to list actual readiness. Verified headless end-to-end with QEMU ESP32-C5.

**Consequences:** Real in-page LED/screen tests still need the Hardwire UI; untested assumption that a page started by user could be used simultaneously is not relied on.

## D5 — Real-board flashing requires explicit confirmation

**Context:** Flashing can change a physical device; Hardwire asks before irreversible operations only for erases/fuses, not ordinary flashes.

**Decision:** `hardwire_flash` refuses non-`sim:` devices unless `confirm: true`; virtual boards need no confirmation. Diagnostic reads (`status`, `monitor`, `virtual` debug) stay available without confirmation.

## D6 — Strict options, fail closed at load

**Context:** A typo in OpenCode config should be visible immediately rather than at first board use.

**Decision:** Unknown options, wrong types and out-of-range bounds throw during plugin setup; `/api/plugin` reports the plugin failed and the server log names the option key (never values). Defaults choose first-free port, default Hardwire data dir and `openai` agent.

## D7 — Tests use a fake Hardwire server plus live evidence

**Decision:** Bun tests spawn a fake Hardwire process enforcing Host/Cookie/Origin/token semantics and exercising all tool paths. A separate live run against Hardwire 1.1.19 (AVR Uno build, QEMU ESP32-C5 flash/monitor, debug registers) plus the 1.1.22 upgrade check are recorded in `EVIDENCE.md`; the fake server is never presented as live Hardwire.

## D8 — Desktop workbench tab via the browser contract and `#workbench`, not `ui.embed`

**Context:** OpenCode Desktop GUI plugins can embed an isolated web surface (`ui.embed`), but third-party `Embeds` contexts are private and do not use the remote-server loopback tunnel; third-party direct `BrowserService` calls are also gated for remote servers. The `Contracts.Use("browser")` contract is the official route for a plugin to open a page in the routed session's side-panel browser, and its tab uses the browser's remote-server tunnel. Hardwire's CSP also refuses script-inserted `<style>` tags, so CSS cannot simply be injected into the page from outside.

**Decision:** The GUI half opens `http://127.0.0.1:<port>/?token=...#workbench` through `Contracts.Use("browser").experimental.open`. On Hardwire 1.1.19–1.1.28 the patched page reads `#workbench` and adopts a constructed stylesheet (allowed by CSP) that hides Hardwire's rail, chat, composer and narrow-screen switcher, so the workbench fills the tab while OpenCode keeps its composer below the chat. From Hardwire 1.2.0 the page answers `#workbench` itself (`data-mode="workbench"` plus rules in `shell.css`) and nothing is injected, so its deliberate fallback to the full page (a session asking the user something, the server offline) keeps working. A session store flag avoids reopening a tab on every Desktop start; `/hardwire` opens a fresh one.

**Consequences:** The live GUI half depends on a small Hardwire patch (`scripts/patch-hardwire.py`), documented and idempotent: the persisted cookie on every verified version, the stylesheet only before 1.2.0. The workbench-only layout persists across page reloads because `#workbench` stays in the URL; the fixed port plus persisted Hardwire cookie let the restored tab keep working after daemon restarts. Without the injection on a 1.1.x checkout, `#workbench` is ignored and Hardwire's own wide button remains the manual fallback.

## D9 — RPC instead of reading server files for the link

**Context:** The Desktop GUI half runs on the Desktop machine, not on the OpenCode server, so it cannot read the server plugin's memory or filesystem directly.

**Decision:** The server plugin registers an RPC method `opencode.hardwire/view` via `ctx.rpc.register`; the GUI half calls it with `Server.RpcAsync` (capability `server-rpc`). It returns the newest unused single-use link or a sanitized error note; no token is logged or persisted by the GUI.

**Consequences:** Works for sessions attached to a remote server; the GUI only needs the `embeds` and `server-rpc` capabilities. No extra HTTP listener or file handoff is introduced.


## D10 — Ship one OpenCode skill and expose Hardwire's skills through a tool

**Context:** Hardwire ships hardware know-how skills (`bare-metal`, `sensor-driver`, `github-leapfrog`, `print3d-enclosure`, `reverse-engineering`, `team-scale`) loaded by its own agent over its MCP `find`/`run`, which OpenCode does not call. OpenCode sessions loading the plugin otherwise get only tool descriptions and board cards.

**Decision:** The server plugin registers a concise bundled OpenCode `hardwire` skill with `ctx.skill.transform` (workflow, board types, confirmation rules, workbench tab, how to load Hardwire skills). A new `hardwire_skill` tool locates and parses Hardwire's own `skills/*.md` files (mirroring `skills.py` sections/`Needs:` and extra pages) and returns the list, an overview, or a section with its needed sections. Resolution uses the `skillsDir` option, then `cwd/hardwire/skills`, then a Python import probe for the configured command; failure is a clear `skills_unavailable` error.

**Consequences:** OpenCode agents get the same hardware know-how as Hardwire's own agent without using Hardwire chat. Skill text can mention Hardwire's `find`/`run`; the bundled skill explains those are Hardwire-chat shortcuts and points at the skills `dir` for helper scripts. Hardwire skill format is parsed from 1.1.19/1.1.22 and fails closed on unexpected files.
