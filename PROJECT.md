---
type: Project
title: "opencode-hardwire"
description: "OpenCode V2 plugin wrapping Hardwire's local board tools: build, flash, monitor and virtual-board control"
tags: [project, opencode, plugin, hardware, hardwire]
x-lab-owner: "Oracle"
x-lab-stage: evaluated
x-lab-target: "opencode-plugin"
x-lab-victory: "An OpenCode V2 server plugin that starts or connects to a local Hardwire daemon, opens a Hardwire chat per OpenCode session/board, and exposes status, open, build, flash, monitor and virtual-board tools with tests, isolated-server load verification, and a real Hardwire headless run"
x-lab-created: "2026-12-30T15:18:43Z"
x-lab-updated: "2027-01-02T12:28:29Z"
---

# opencode-hardwire

OpenCode V2 server plugin wrapping Hardwire's local board tools so an OpenCode agent can build, flash, monitor and inspect microcontroller boards without leaving the coding session.

## Purpose

OpenCode agents can write firmware; Hardwire supplies the missing board layer: board cards, build frameworks (Arduino CLI, PlatformIO, ESP-IDF, Pico SDK), firmware artifacts, flashing, serial monitoring, virtual boards (browser engine, QEMU, Renode), pins, logic analyzer, screenshots and debug registers. This plugin exposes those capabilities as OpenCode tools while leaving Hardwire as the engine and OpenCode as the agent.

## Scope

- Managed loopback Hardwire daemon: spawn `hardwire --no-open`, consume the one-time token into a cookie, send origin/cookie headers, restart cleanly if it exits, dispose it on plugin unload.
- Session mapping: `hardwire_open` resolves the OpenCode session directory, matches/creates a Hardwire chat for a virtual board or USB device, and remembers it per OpenCode session.
- Tools: `hardwire_status`, `hardwire_open`, `hardwire_build`, `hardwire_flash` (real boards require `confirm: true`), `hardwire_monitor`, `hardwire_virtual` (`pins`, `logic`, `screenshot`, `reset`, `simulate`, `debug`), `hardwire_skill` (list/read Hardwire's built-in hardware skills), and `hardwire_view` (fresh single-use UI link), plus the `opencode.hardwire/view` RPC for the Desktop GUI half.
- Bundled OpenCode `hardwire` skill registered at setup (`ctx.skill.transform`); Hardwire skill files read from `skillsDir`, `cwd/hardwire/skills` or a Python probe.
- Desktop GUI half (`gui/`): opens the Hardwire workbench in the routed session's side-panel browser tab through `Contracts.Use("browser")`, using the `#workbench` fragment that Hardwire 1.2.0+ answers itself (and that the patch script injects into 1.1.x pages: rail/chat/composer hidden, workbench only), records its own tab handle per session, opens only on `/hardwire` (nothing opens on its own), and offers `/hardwire`.
- Job handling: polls/wait for long Hardwire jobs, converts Hardwire refusals into clear tool errors, caps output size, never logs tokens/cookies or credentials.
- Upstream watch: `scripts/upstream-watch.py` snapshots releases and the files/patch targets this plugin depends on (daily lab automation reviews changes).
- Tests (Bun + fake Hardwire server), GUI/package/patch tests against the OpenCode 2.6.7 declaration allowlist, isolated OpenCode 2.6.7 load, live headless Hardwire verification (QEMU ESP32-C5 serial/monitor/debug, AVR Uno build), live `#workbench` page check, and OKF docs.

## Victory criteria

- `bun test` covers options validation, token/cookie/origin auth, status, open/reuse chats, build/flash/monitor/virtual arguments, real-board confirmation, slow-job polling, start failures, dispose cleanup and tool registration; all pass.
- `bash scripts/isolated-load.sh --fail-closed` passes against OpenCode 2.6.7: plugin active with eight tools listed, bundled skill registered; invalid options fail closed.
- GUI/package/patch tests pass (`tests/test-package.mjs`, `tests/test-gui.mjs`, `tests/test-patch.mjs`), and the live `#workbench` page shows only the workbench with Hardwire's rail/chat hidden.
- Live against Hardwire 1.1.19 (upgrade checks on 1.1.22, 1.1.28, 1.2.0, 1.2.1 and 1.4.1; live now 1.4.1): status reports boards/tools; `hardwire_build` builds the Uno blink sketch to a 5,753-byte hex; `hardwire_flash` floads the ESP32-C5 tick image into headless QEMU; `hardwire_monitor` returns the tick lines; `hardwire_virtual` reads QEMU debug registers.
- No token/cookie appears in logs, tool output or errors.

## Non-goals

- Porting Hardwire to TypeScript or running Hardwire's own agent/chat loop (OpenCode is the agent).
- Managing Hardwire API keys, agent logins, installers, slicers or CAD/3D enclosure UI.
- Automatically opening a browser page for in-page boards; in-page Uno/Pico/ESP32-S3/C3/C6 need a Hardwire page open, while headless use targets QEMU/Renode boards.
- Auto-installing QEMU, Renode, arduino-cli, ESP-IDF or USB drivers.

## Evaluation plan

- Objective checks: `bash scripts/test.sh` (`bun test`), `bash eval/evaluate.sh` (tests + OKF validation), `bash scripts/isolated-load.sh --fail-closed` (disposable OpenCode 2.6.7 server), live script/evidence under `EVIDENCE.md`.
- Judgment rubric: `eval/criteria.md`.
- Promotion target and deploy owner: `opencode-plugin`; install locally in OpenCode config with Hardwire installed on the host.

## Stage history

- 2026-12-30: Chartered from the Hardwire Try Next test and built with tests, isolated load, and live Hardwire verification; stage `evaluated` after `lab eval`.
- 2027-01-01: Hardwire 1.2.0 upgrade check (0.2.2): Hardwire answers `#workbench` itself now, so `scripts/patch-hardwire.py` injects the workbench stylesheet only into 1.1.x checkouts and keeps the persisted-cookie patch on every verified version; patch tests cover a 1.2.0-shaped page. Pinned and live Hardwire 1.2.1 (fix release; the five watched files are byte-identical to 1.2.0), installed with the cookie patch only and the native `#workbench`; stage stays `evaluated`.
- 2027-01-02: Hardwire 1.4.1 upgrade check: the five watched files are byte-identical to 1.2.1 and only the skills changed among the watched items (`print3d-enclosure` updated, `schematic-to-breadboard` added). Pin and live install moved to 1.4.1 with the cookie patch only and the native `#workbench`; no plugin code change (0.2.2); stage stays `evaluated`.
