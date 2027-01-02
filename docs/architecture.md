---
type: System
title: "opencode-hardwire architecture"
description: "Components, auth, tool flow and boundaries of the OpenCode plugin wrapping Hardwire."
tags: [architecture, opencode, plugin, hardwire]
status: stable
---

# Overview

`opencode-hardwire` has two halves. The **server plugin** (TypeScript, OpenCode server process) leaves Hardwire (Python) as the engine and exposes its board verbs as OpenCode tools, plus an RPC (`opencode.hardwire/view`) that returns a fresh single-use Hardwire UI link for the Desktop GUI half. The plugin spawns Hardwire lazily as a loopback child process, authenticates with Hardwire's one-time token/cookie exchange, and maps each OpenCode session to a Hardwire chat. The **Desktop GUI plugin** (`gui/`, Rune Psychoscript/CommonJS) uses the `browser` contract to open the linked page with `#workbench` in a session side-panel browser tab; the Hardwire page reads that fragment and shows only the workbench (by itself from 1.2.0; through the patch script's stylesheet on 1.1.19–1.1.28).

# Components

| Component | Responsibility | Location |
| --- | --- | --- |
| Server plugin entry | Validate options at setup, register eight tools + RPC + bundled `hardwire` skill, log active line, dispose tools/daemon | `index.ts` |
| Options | Strict validation of command/cwd/dataDir/port/agent/env/timeouts/output cap; fail closed | `logic.ts` |
| Hardwire client | Spawn `hardwire --no-open`, parse one-time link, exchange for cookie, keep fresh single-use browser link, send `Origin` on writes, HTTP JSON with timeouts | `logic.ts` |
| Service | Active chat per OpenCode session, board lookup/readiness, `status`, `open`, `build`, `flash`, `monitor`, `virtual`, `browserLink`, job `wait` polling | `logic.ts` |
| Tools | `hardwire_status`, `hardwire_open`, `hardwire_build`, `hardwire_flash`, `hardwire_monitor`, `hardwire_view`, `hardwire_virtual` | `index.ts` |
| RPC | `opencode.hardwire/view` returns `{url, note}` (or `{note, error}`) for the Desktop GUI half | `index.ts` |
| Bundled skill | OpenCode skill `hardwire` content registered with `ctx.skill.transform` | `skill.ts` |
| Hardwire skills reader | Locates Hardwire's `hardwire/skills/*.md` (from `skillsDir`, `cwd`, or Python import probe) and parses skills/sections/needs for `hardwire_skill` | `hardwire-skills.ts` |
| GUI plugin | `Contracts.Use("browser")` + `experimental.open` to open the `#workbench` link in the session side-panel browser tab; session store records opened state; `/hardwire` command | `gui/plugin.toml`, `gui/init.js` |
| Hardwire patch | Persistent browser cookie in Hardwire's store (every verified version); on Hardwire 1.1.19–1.1.28 also the `#workbench` adopted stylesheet that hides rail/chat/composer/phone switcher (1.2.0 and later answer `#workbench` themselves, so nothing is injected there) | `scripts/patch-hardwire.py` |
| Tests | Bun server tests + fake Hardwire server; Node GUI/package/patch tests with OpenCode 2.6.7 contract allowlist | `logic.test.ts`, `plugin.test.ts`, `tests/*.mjs`, `test-fixtures/fake-hardwire.ts` |

# Interfaces and data flow

1. Tool call enters `index.ts`; session folder is resolved from `input.folder` (relative to the OpenCode session directory) or `ctx.session.get(sessionID).location.directory`.
2. Service `ensure()` starts Hardwire (`command ... --no-open [--port N] [--data DIR]`) with merged env, parses `Open: http://127.0.0.1:<port>/?token=...` from stdout/stderr, performs `GET` with manual redirect to capture `Set-Cookie: hardwire_<port>=<cookie>`, and stores only base URL + cookie in memory. The link token is never logged; sanitization redacts `token=` in errors.
3. HTTP writes send `Cookie`, `Origin: http://127.0.0.1:<port>` (required by Hardwire), and JSON bodies; reads send `Cookie`. Hardwire refusals (`{error:{code,message,problems,get}}`) become `HardwireError` and concise tool error content.
4. `hardwire_open` reads `/api/state`, resolves a virtual board by id/name (requires `sim.available`), or a USB device id, reuses/creates a Hardwire chat via `/api/sessions` with `agent` (default `openai`; no prompt), stores the active chat per OpenCode session, and returns the board card from `/api/boards/{id}`.
5. `hardwire_build`/`flash`/`monitor`/`virtual` call `POST /api/run` with `{session, name, arguments}`. If the job is still running after Hardwire's 50 s call budget, the service calls `wait` for the job id until done/failed/cancelled or `jobTimeoutMs`. Flashing a non-`sim:` device requires `confirm: true`.
6. Dispose stops the child process (SIGTERM), clears active chats and rejects later calls as `disposed`.
7. `hardwire_skill` lists Hardwire's built-in skills (from `skillsDir`, `cwd/hardwire/skills`, or a Python probe of the configured command) and reads a skill overview or one section plus its `Needs:` sections. `skill.ts` registers the bundled OpenCode `hardwire` skill at setup so sessions loading the plugin get the workflow guidance.
8. `hardwire_view` (and the RPC `opencode.hardwire/view`) returns the newest unused single-use browser link (and never logs it). The Desktop GUI plugin appends `#workbench`, asks the `browser` contract to open it in a tab of the routed session on any server, and records `{opened: true, handle}` in its `ui` session store. Later Desktop starts call the RPC (starting Hardwire for the restored tab) but do not open another tab; `/hardwire` opens a fresh tab and closes its own previous handle when it still owns it.

# Boundaries and limits

- In-page virtual boards run only when a Hardwire page has the chat open; headless runs use QEMU boards (`esp32-c5`, `esp32-c61`, `esp32-h2`, `esp32-p4`) or Renode (`stm32f4`).
- The GUI half uses the official `browser` contract (third-party plugins' direct `BrowserService` calls are gated for remote servers); the page's workbench-only layout comes from the `#workbench` fragment. Hardwire 1.2.0 and later handle it by themselves and show the full page again while a session asks the user something or the server is offline; on 1.1.19–1.1.28 the patched page handles it. Without the injection (an unpatched 1.1.x checkout), Hardwire's own "Use the whole width" button hides chat and rail for that page view only.
- Fixed `port` (recommended 8765) plus Hardwire's persisted browser cookie keep a restored workbench tab on the same origin and signed in across daemon restarts.
- The plugin never handles Hardwire agent credentials, never prompts an agent, and never installs tools (`arduino-cli`, QEMU, Renode, ESP-IDF) — it reports missing items with install hints via `hardwire_status`.
- Local-first: Hardwire binds `127.0.0.1`; no network listener is added by the plugin.
- Hardwire's HTTP API is alpha and version-dependent (verified against 1.1.19, 1.1.22, 1.1.28, 1.2.0, 1.2.1 and 1.4.1; contract includes `find`/`run`, 16 verbs in 1.1.x and 18 in 1.2.0, where the added `render` and `lookup` are gated and unused by the plugin). The patch script matches 1.1.19–1.1.28 sources and fails closed when patterns differ; on 1.2.0 and later it injects nothing and only keeps the persisted cookie.
