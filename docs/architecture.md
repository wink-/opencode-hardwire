---
type: System
title: "opencode-hardwire architecture"
description: "Components, auth, tool flow and boundaries of the OpenCode plugin wrapping Hardwire."
tags: [architecture, opencode, plugin, hardwire]
status: stable
---

# Overview

`opencode-hardwire` is an OpenCode V2 server plugin. It leaves Hardwire (Python) as the engine and exposes its board verbs as OpenCode tools. The plugin runs in the OpenCode server process (Bun), spawns Hardwire lazily as a loopback child process, authenticates with Hardwire's one-time token/cookie exchange, and maps each OpenCode session to a Hardwire chat.

# Components

| Component | Responsibility | Location |
| --- | --- | --- |
| Plugin entry | Validate options at setup, register six tools, log active line, dispose tools + daemon | `index.ts` |
| Options | Strict validation of command/cwd/dataDir/port/agent/env/timeouts/output cap; fail closed | `logic.ts` |
| Hardwire client | Spawn `hardwire --no-open`, parse one-time link, exchange for cookie, send `Origin` on writes, HTTP JSON with timeouts | `logic.ts` |
| Service | Active chat per OpenCode session, board lookup/readiness, `status`, `open`, `build`, `flash`, `monitor`, `virtual`, job `wait` polling | `logic.ts` |
| Tools | `hardwire_status`, `hardwire_open`, `hardwire_build`, `hardwire_flash`, `hardwire_monitor`, `hardwire_virtual` | `index.ts` |
| Tests | Options/error formatting, fake Hardwire server (token/cookie/Origin enforcement), tool wiring, start failures, dispose | `logic.test.ts`, `plugin.test.ts`, `test-fixtures/fake-hardwire.ts` |

# Interfaces and data flow

1. Tool call enters `index.ts`; session folder is resolved from `input.folder` (relative to the OpenCode session directory) or `ctx.session.get(sessionID).location.directory`.
2. Service `ensure()` starts Hardwire (`command ... --no-open [--port N] [--data DIR]`) with merged env, parses `Open: http://127.0.0.1:<port>/?token=...` from stdout/stderr, performs `GET` with manual redirect to capture `Set-Cookie: hardwire_<port>=<cookie>`, and stores only base URL + cookie in memory. The link token is never logged; sanitization redacts `token=` in errors.
3. HTTP writes send `Cookie`, `Origin: http://127.0.0.1:<port>` (required by Hardwire), and JSON bodies; reads send `Cookie`. Hardwire refusals (`{error:{code,message,problems,get}}`) become `HardwireError` and concise tool error content.
4. `hardwire_open` reads `/api/state`, resolves a virtual board by id/name (requires `sim.available`), or a USB device id, reuses/creates a Hardwire chat via `/api/sessions` with `agent` (default `openai`; no prompt), stores the active chat per OpenCode session, and returns the board card from `/api/boards/{id}`.
5. `hardwire_build`/`flash`/`monitor`/`virtual` call `POST /api/run` with `{session, name, arguments}`. If the job is still running after Hardwire's 50 s call budget, the service calls `wait` for the job id until done/failed/cancelled or `jobTimeoutMs`. Flashing a non-`sim:` device requires `confirm: true`.
6. Dispose stops the child process (SIGTERM), clears active chats and rejects later calls as `disposed`.

# Boundaries and limits

- In-page virtual boards run only when a Hardwire page has the chat open; headless runs use QEMU boards (`esp32-c5`, `esp32-c61`, `esp32-h2`, `esp32-p4`) or Renode (`stm32f4`).
- The plugin never handles Hardwire agent credentials, never prompts an agent, and never installs tools (`arduino-cli`, QEMU, Renode, ESP-IDF) — it reports missing items with install hints via `hardwire_status`.
- Local-first: Hardwire binds `127.0.0.1`; no network listener is added by the plugin.
- Hardwire's HTTP API is alpha and version-dependent (verified against 1.1.19; contract includes `find`/`run`, 16 verbs).
