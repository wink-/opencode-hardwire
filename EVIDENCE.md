# Evidence — opencode-hardwire

## Automated tests (2026-12-30)

- `bun test`: 18 pass / 0 fail / 223 expect() calls across `logic.test.ts` (options incl. `skillsDir`, error formatting, fake Hardwire server auth/cookie/Origin, status/browser link, open/reuse, build/flash/monitor/virtual, real-board confirm gate, slow job wait polling, start failures, timeout, dispose) and `plugin.test.ts` (mock OpenCode plugin context, eight tools, bundled `hardwire` skill registration/cleanup, `hardwire_skill` listing/reading/sections/needs/error paths, folder resolution, device flows, fail-closed option validation, `opencode.hardwire/view` RPC registration and cleanup).
- `node tests/test-package.mjs`: PASS — `gui/plugin.toml` satisfies OpenCode 2.6.7 `plugin.schema.json` (digest checked), capabilities exactly `embeds` + `server-rpc`, `ui` session store declared, `exports["./gui-experimental"]` resolves to `gui/plugin.toml`.
- `node tests/test-gui.mjs`: PASS — GUI half in a strict mock host checking every spec/service/context member against the OpenCode 2.6.7 declaration allowlist: command registration, `Contracts.Use("browser")` + `experimental.open`, `#workbench` link, auto-open once per session (RPC still starts Hardwire on later starts), `/hardwire` command opens a fresh tab and closes its prior own handle, RPC/browser/attached/canOpen error paths.
- `node tests/test-patch.mjs`: PASS — `scripts/patch-hardwire.py` applies both Hardwire patches to a minimal fake checkout, reports `--check` status correctly, is idempotent, and refuses source that does not match.
- `bash scripts/isolated-load.sh --fail-closed`: PASS against disposable OpenCode 2.6.7 server:
  - valid config: plugin `opencode.hardwire` active; log `[hardwire] active tools=8 listed=true managed=on`
  - invalid config `{port:"nope"}`: plugin status `failed`, server kept running, load rejected `port must be an integer from 1 to 65535`.

## Live workbench page check (2026-12-30, OpenCode browser tab)

- Applied `scripts/patch-hardwire.py` to the installed Hardwire 1.1.19 checkout (`~/.local/share/hardwire`; backups kept in the lab archive) and set the server plugin option `port: 8765`.
- Daemon start logged `server started port=8765`; `opencode.hardwire/view` RPC returned a single-use link on port 8765 and stored a persistent `browser_cookie` row in Hardwire's own SQLite store.
- Opened `http://127.0.0.1:8765/?token=…#workbench` in an OpenCode browser tab: redirect preserved `#workbench`; computed styles showed `.rail` and `.chat` `display:none`, `.work` `display:flex` at the full pane width (1056×902); `document.adoptedStyleSheets.length === 1`; screenshot showed the Arduino Uno bench (OLED, NeoPixel ring, LED, buttons, knobs, temperature, serial monitor) with Hardwire's chat/composer hidden. Screenshot in the lab archive: `hardwire-live-demo/hardwire-components-20261230.png`.
- Live `hardwire_view` tool and RPC still return clean JSON; tokens are redacted from logs/evidence.

## Bundled skill + Hardwire skills (live, 2026-12-30)

- After the server plugin reload, the OpenCode session's available skills list includes `hardwire` — **Hardwire**: use for microcontroller boards with the hardwire tools (registered through `ctx.skill.transform`; id `hardwire`, path `skill://hardwire/SKILL.md`, content in `skill.ts`).
- `hardwire_skill` live calls (resolving skills from plugin `cwd` `~/.local/share/hardwire/hardwire/skills`):
  - list: 6 skills — `bare-metal` (17 sections), `github-leapfrog` (3), `print3d-enclosure` (4), `reverse-engineering` (5), `sensor-driver` (3), `team-scale` (0); returns the skills `dir` and section ids/titles/sizes.
  - `{name:"sensor-driver"}`: overview (`# Check a sensor driver`, `When: …`, always text, section list), 843 chars.
  - `{name:"bare-metal", section:"swd"}`: section + its needed sections, 3,304 chars.
- Unit tests cover the parser's `## id: title` sections, `Needs:` ordering, extra `<name>/*.md` pages, `{dir}` substitution, unknown skill/section errors, section-requires-name, bad types, and `skills_unavailable` when no skills folder can be found.

## Not verified / limitations

- The Desktop GUI plugin was not yet installed/loaded in Rob's OpenCode Desktop window on this host (no Desktop binary here): its live pass is pending. It was verified by declaration allowlist, mock-host tests, and the live `#workbench` page check above.
- In-page virtual boards (Uno/Pico/ESP32/S3/C3/C6) require the Hardwire workbench page to stay open; the page-level Uno bench rendered in the workbench tab, but a plugin-driven in-page board run in that tab was not re-run after the GUI half landed.

## Live Hardwire 1.1.19 run (headless, archive/opencode-hardwire-live/live.ts)

A Hardwire 1.1.19 checkout, launched via plugin config `command:["python3","-m","hardwire"]` with user-space `arduino-cli` and Espressif QEMU 9.2.2 on `PATH`:

- `hardwire_status`: connected; `hardwire 1.1.19`; `qemu-system-riscv32 9.2.2` and `arduino-cli 1.6.1` installed; 47 virtual boards ready (including `esp32-c5`, `esp32-c61`, `esp32-h2`, `esp32-p4`, Uno/Pico/ESP32 in-page boards); `env`/`esptool`/`renode` reported missing with install hints.
- `hardwire_open` `{board:"uno"}` in project folder `project`: created a Hardwire chat targeting `sim:uno`; board card returned (facts/pins/build/flash).
- `hardwire_build` `{path:"blink"}` (Arduino Uno blink + Serial sketch): built in 2.6 s → artifact `blink-uno.hex`, 5,753 bytes, sha256 `3ee53ba0c1017b6481a66c4127e9cf0115625d6fdd51d06fd7eb52b90944934f` (matches direct arduino-cli compile).
- `hardwire_open` `{board:"esp32-c5"}`: chat targeting `sim:esp32-c5`.
- `hardwire_flash` `{path:"tick-c5.ino.merged.bin"}`: flashed to `sim:esp32-c5` with runner `qemu`.
- `hardwire_monitor` `{seconds:5}`: returned 20 lines including ESP-ROM boot and repeating `tick-c5: tick`.
- `hardwire_virtual` `{action:"pins"}`: returned ESP32-C5 pin map; `{action:"debug", debugAction:"registers"}`: returned QEMU registers (`pc`, `mhartid`, `mstatus`, …).
- `live-log.txt`: only `[hardwire] server started port=8765`; token/cookie grep = 0 occurrences in logs and results.
- Dispose stopped Hardwire + QEMU; no leftover `qemu-system-riscv32` processes.

## Upstream Hardwire 1.1.22 upgrade check (2026-12-30)

- Upstream released v1.1.20, v1.1.21 and v1.1.22 on 2026-12-30; `scripts/upstream-watch.py` reports latest `v1.1.22` and both patch patterns still present. Changes 1.1.19→1.1.22 add Cardputer/Cardputer-Adv virtual keyboards, DeepSeek/Qwen agent presets, docs and Chinese README; no breaking changes to the server auth/cookie line, `main.js` layout, skills format or the `opencode-hardwire` request/response usage.
- Installed the patched 1.1.22 source at `~/.local/share/hardwire` (1.1.19 backup at `archive/hardwire-live-1.1.19-patched`), kept `port: 8765` and the persisted `browser_cookie`; `hardwire_status` reports `hardwire 1.1.22`, 47 virtual boards ready including `m5stack-cardputer-adv`; the workbench tab reloaded on `#workbench` with `.rail`/`.chat` hidden and `.work` visible. `scripts/upstream-watch.py` rerun with pinned `1.1.22` reports Status OK.

## Upstream Hardwire 1.1.28 upgrade check (2026-12-31)

- Upstream released v1.1.28 on 2026-12-31 (05:16Z); `scripts/upstream-watch.py` reported latest `v1.1.28` against pin 1.1.22 with both patch patterns present. Changes 1.1.22→1.1.28 in the files this plugin depends on: `api-contract.json` gains an optional `vcd` argument on the `logic` capture verb and optional `vcd_path`/`vcd_bytes` return fields (additive; the plugin's `hardwire_virtual` sends only known arguments), and the `sensor-driver` skill adds fault-injection examples inside one section (content only; the other five skills are byte-identical). `server.py` (auth/cookie/port), `static/js/main.js`, `static/css/shell.css` and `skills.py` are unchanged. Release notes: Heltec WiFi LoRa 32 V4 board card (compile-verified only), an XIAO ESP32-C5 `GPIO14` warning, and an in-repo `CHANGELOG.md`.
- Installed the patched 1.1.28 source (release tarball, SHA-256 `836d9292…074f895`) at `~/.local/share/hardwire` after moving the patched 1.1.22 tree to `archive/hardwire-live-1.1.22-patched-<stamp>`; `patch-hardwire.py` applied both patches and `--check` passed; the plugin's data directory (cookie store) was not touched. A plugin reload stopped the old daemon; `hardwire_status` started the new one on port 8765 and reports `hardwire 1.1.28`, 48 virtual boards ready, `hardwire_skill` reading the updated `sensor-driver`. `scripts/upstream-watch.py` rerun with pinned `1.1.28` reports Status OK. The workbench tab itself was not re-checked (no Desktop browser reachable from the watcher run).

## Upstream Hardwire 1.2.1 upgrade check (2027-01-01)

- Upstream released v1.2.0 on 2027-01-01 (03:36Z) and the fix release v1.2.1 the same day (15:47Z; breadboard row labels and printed-case fit). `scripts/upstream-watch.py` reported latest `v1.2.0` against pin 1.1.28 (Status CHANGED) with both patch patterns present, and `native #workbench present` for v1.2.1. The five watched files of 1.2.1 are byte-identical to 1.2.0 (`api-contract.json`, `server.py`, `main.js`, `shell.css`, `skills.py`); among the skills only `print3d-enclosure` changed (`print3d-enclosure.md` and its `render.py` helper), and in the full tree 57 files change and 17 part images are added (board JSON files, the wiring schema, drawings, the headless render, bench JSON files). Changes 1.1.28→1.2.0 in the files this plugin depends on: `api-contract.json` is additive around what the plugin uses (`build` returns add a `file` field, `logic` returns add `caller`/`calls` source facts, `POST /api/sessions` gains an optional `fallback` board and `session` gains `steers` with object `queued` items, none of which the plugin reads; the new gated `render` and `lookup` verbs and the reworked `/api/artifacts/{id}/resolve` body are not called by the plugin); `skills.py` is byte-identical; the skills add `fast-graphics.md` and change `bare-metal`, `github-leapfrog`, `print3d-enclosure` and `sensor-driver` in content; `server.py`, `main.js` and `shell.css` change around the page, which now answers `#workbench` itself (`dock()` sets `data-mode="workbench"` while the server is online and no session needs the user; `shell.css` hides all but `.work`), while the auth/cookie line the patch replaces is unchanged (`server.py:198`).
- `scripts/patch-hardwire.py` (0.2.2) therefore injects the `#workbench` stylesheet only into Hardwire before 1.2.0: it detects the native mode (the `location.hash === '#workbench'` check in `main.js` or the `data-mode="workbench"` rules in `shell.css`) and reports `native #workbench present; injection skipped`; an injected block still sitting in such a checkout is refused, because its unconditional sheet would hide Hardwire's questions and offline message. Dry run on a copy of the 1.2.0 source: `main.js: native #workbench present; injection skipped`, `server.py: applied`, then `--check` exit 0 with `server.py: already patched`; `main.js` and `shell.css` byte-identical afterwards. A copy of the 1.2.1 source gives the same lines and byte-identical `main.js` and `shell.css`. `node tests/test-patch.mjs` covers a 1.2.0-shaped page next to the 1.1.x one (the new block fails against the previous script).
- The live install with 0.2.2 is 1.2.1 (installed 2027-01-01; release tarball, 9,748,737 bytes, SHA-256 `ca24aa1b…107ed53`) at `~/.local/share/hardwire`: cookie patch only, native `#workbench`. `patch-hardwire.py` reports `main.js: native #workbench present; injection skipped` and `server.py: applied`, `--check` passes, and the workbench tab uses Hardwire's own `#workbench` mode, including its fallback to the full page while a session asks the user something or the server is offline. The plugin's data directory (cookie store) is not touched.

## Upstream Hardwire 1.4.1 upgrade check (2027-01-02)

- Upstream released v1.3.0 (00:50Z), v1.4.0 (06:34Z) and the hotfix v1.4.1 (07:54Z) on 2027-01-02. The daily watch moved the pin from 1.2.1 to 1.4.1 as compatible and low risk; `scripts/upstream-watch.py` rerun at pin 1.4.1 reports Status OK with `main.js: native #workbench present`. The five watched files of 1.4.1 are byte-identical to 1.2.1 (`api-contract.json`, `server.py`, `main.js`, `shell.css`, `skills.py`), so nothing changed in the HTTP API the plugin uses, in the auth/cookie line or in the page's `#workbench` mode. Among the watched items only the skills changed: `print3d-enclosure.md` changed and `schematic-to-breadboard.md` was added (8 skills; `skills.py` is unchanged, so `hardwire_skill` lists and reads them as before). Release notes: ambiguous two-value part names are no longer guessed and written into saved plans, the amber-LED-as-red schematic import regression is fixed, and an ESP32-CAM board was added.
- Dry run of `patch-hardwire.py` (0.2.2) on a scratch copy of the 1.4.1 source with the release `server.py`: `main.js: native #workbench present; injection skipped`, `server.py: applied`, then `--check` exit 0 with `server.py: already patched`; `main.js` and `shell.css` byte-identical afterwards.
- The live install is 1.4.1 since 2027-01-02 12:20Z (release tarball, 10,217,791 bytes, SHA-256 `73589dad…1f8d37f`) at `~/.local/share/hardwire`: cookie patch only, no injected block, so the workbench tab uses Hardwire's own `#workbench` mode; its `server.py` and `main.js` are byte-identical to the dry run's. The previous live tree (patched 1.2.1) is kept at `archive/hardwire-live-1.2.1-patched-20270102T122047Z`.

## Not verified / limitations (server tools)

- In-page virtual boards (Uno/Pico/ESP32/S3/C3/C6) need the Hardwire page open; the server tools expose Hardwire's `no_page` refusal and the workbench tab keeps the page open when opened by the Desktop GUI half.
- Real USB flashing/monitor and Renode boards were not exercised (no hardware/Renode installed); confirmation gate is unit tested.
- Long-running jobs beyond the 50 s Hardwire call budget use `wait` polling; the fake server covers running→done transitions, not a multi-minute real build.

## Opt-in workbench tab (2026-12-31)

- Rob asked that Hardwire start only when asked. The Desktop GUI half no longer auto-opens the workbench tab on session load or Desktop start; `/hardwire` (palette or slash) opens it, closing the plugin's previous own tab first. The server half was already lazy: the daemon starts on the first Hardwire tool call and is then kept managed (restarted by the next tool call if it is down). No idle stop was added: an in-page workbench tab talks to the daemon directly, which the plugin cannot see, so an idle timer would stop the daemon under an active tab.
- `node tests/test-gui.mjs`: loading a session, routing changes, a restored tab and the browser becoming ready make no RPC and open nothing; the command opens the tab; error paths toast only after the command runs. 18 Bun tests, package and patch suites unchanged.
