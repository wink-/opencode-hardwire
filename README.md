# opencode-hardwire

OpenCode V2 server plugin wrapping [Hardwire](https://github.com/Keven-Crick/hardwire)'s local board tools: build, flash, monitor and inspect microcontroller boards from an OpenCode session.

OpenCode remains the agent. Hardwire supplies the board layer: board cards, build frameworks, firmware artifacts, flashing, serial monitor, virtual boards, pins, logic analyzer, screenshots and debug registers.

## What it does

- Starts a local Hardwire daemon on demand (`hardwire --no-open`), reads the one-time loopback link, exchanges it for a cookie, and sends the required `Origin` header on writes. Generates no credentials and writes nothing outside Hardwire's own data directory.
- Maps each OpenCode session to a Hardwire chat for a chosen board and project folder, reusing an existing matching chat.
- Exposes six tools:

| Tool | Purpose |
| --- | --- |
| `hardwire_status` | Hardwire version, installed/missing board tools, virtual boards ready now, USB devices, active chat |
| `hardwire_open` | Open/reuse a Hardwire chat for the session folder and a virtual board (`board`) or USB device (`device`); returns the board card |
| `hardwire_build` | Build the project (Arduino CLI, PlatformIO, ESP-IDF or Pico SDK); returns artifact id/name/size/hash |
| `hardwire_flash` | Flash an artifact id or relative path to the board; real USB boards require `confirm: true` |
| `hardwire_monitor` | Read serial output for a few seconds, optionally `send` a line or stop on `until` |
| `hardwire_virtual` | Virtual board actions: `pins`, `logic`, `screenshot`, `reset`, `simulate`, `debug` |
| `hardwire_view` | Fresh single-use local Hardwire UI link to open in an OpenCode browser tab (shows the full page: chats, Virtual Screen parts, monitor) |

## Show Hardwire's workbench in an OpenCode browser tab

Call `hardwire_view` and open the returned single-use link in an OpenCode browser tab
(`browser.tabs.open`). In the Hardwire page click **Use the whole width** (the diagonal-arrows
button beside the workbench tabs): Hardwire's own rail, chat and composer are hidden and the tab
shows only the workbench (3D Wiring, Virtual Screen, Build Guide, Hardware Explorer, Monitor).
OpenCode's composer stays at the bottom of the session. Keep the Hardwire tab open: in-page
virtual boards (Uno, Pico, ESP32-S3/C3/C6) need the page open, and picking a board such as
Arduino Uno loads its bench demo automatically. Hardwire remembers "wide" only for the current
page view, so reloading the tab returns it to the three-column Hardwire layout; click **Use the
whole width** again.

## Headless vs in-page boards

- **QEMU headless boards** (`esp32-c5`, `esp32-c61`, `esp32-h2`, `esp32-p4`) run without a browser once Espressif QEMU is available on Hardwire's `PATH`. Serial, monitor and debug registers/memory work; QEMU has no pins, screen or LED parts.
- **In-page boards** (`uno`, `pico`, `esp32`, `esp32-s3`, `esp32-c3`, `esp32-c6`, etc.) run inside the Hardwire web page. Hardwire refuses to start them when no page has the chat open (`no_page`). Use a QEMU board for headless runs, or start Hardwire yourself in a browser for those boards.
- **Real USB boards** work through Hardwire's upload tools; `hardwire_flash` requires `confirm: true` for them.
- Renode boards (`STM32F4 Discovery`) work when Renode is installed on Hardwire's `PATH`.

## Requirements

- OpenCode 2.6.7+ with V2 server plugins (tested against 2.6.7 contracts).
- Hardwire installed (`uv tool install hardwire` or `hardwire` on `PATH`), or a Hardwire checkout run with `command: ["python3","-m","hardwire"]` and `cwd`.
- Any build/flash/simulator tools you want Hardwire to use (arduino-cli, ESP-IDF, QEMU, Renode, esptool, etc.) on Hardwire's `PATH`; `hardwire_status` reports what is found and what is missing.

## Configuration

Copy `index.ts`, `logic.ts`, and `package.json` into a local plugin folder (for example `~/.config/opencode/oracle-plugins/hardwire/`) and add a plugin entry to global `opencode.json(c)`:

```jsonc
{
  "plugins": [
    {
      "package": "./oracle-plugins/hardwire",
      "options": {
        "command": ["hardwire"],            // or ["python3","-m","hardwire"] with cwd at a checkout
        "cwd": "/optional/hardwire/checkout",
        "dataDir": "/optional/hardwire-data", // omitted: Hardwire's default ~/.hardwire
        "port": 0,                          // omitted: Hardwire chooses a free port
        "agent": "openai",                  // Hardwire agent id used when creating chats; no prompt is sent
        "env": { "PATH": "/extra/bin:/usr/bin:/bin" },
        "startTimeoutMs": 20000,
        "httpTimeoutMs": 70000,
        "jobTimeoutMs": 300000,
        "defaultMonitorSeconds": 3,
        "maxMonitorSeconds": 20,
        "maxOutputChars": 40000
      }
    }
  ]
}
```

Notes:
- `port` if set must be 1..65535; omit it (recommended) so Hardwire picks a free loopback port.
- `env` is merged over the plugin process environment for the Hardwire child (use it to put QEMU/arduino-cli/etc. on `PATH`).
- Unknown options and bad types fail closed at plugin load (visible in `/api/plugin` state and server log).
- No token or cookie is logged, returned by a tool, or written to plugin state.

## Install and verify

1. Install Hardwire on the same host as the OpenCode server and confirm `hardwire --check` shows tools and virtual boards.
2. Add the plugin entry as above; reload OpenCode (config changes are live, no service restart required for config entries) and check `GET /api/plugin?location[directory]=<dir>` lists `opencode.hardwire` active.
3. In an OpenCode session, call `hardwire_status`, then `hardwire_open` with a board, then `hardwire_build` / `hardwire_flash` / `hardwire_monitor`.
4. Example headless flow: `hardwire_open {board:"esp32-c5"}` → `hardwire_flash {path:"firmware.merged.bin"}` → `hardwire_monitor {seconds:4}`.

## Development

```bash
bun test                     # unit + fake-Hardwire integration tests (16 tests)
bash eval/evaluate.sh        # tests + OKF validation
bash scripts/isolated-load.sh --fail-closed  # disposable OpenCode 2.6.7 load
```

`EVIDENCE.md` records the live Hardwire 1.1.19 verification (real daemon, real QEMU ESP32-C5 headless run, real AVR Uno build).

## Limitations

- In-page virtual boards need an open Hardwire page; this plugin does not open or drive a browser.
- Hardwire's `/api/run` can block up to 50 s per call; long builds are polled with `wait`, bounded by `jobTimeoutMs` (default 5 min).
- The plugin keeps one Hardwire daemon per plugin instance and kills it on unload; a daemon started separately is not adopted.
- Tool output is JSON text, capped at `maxOutputChars`; screenshot images inside JSON can be truncated; use the Hardwire page for full visuals.
- Hardwire is alpha and its HTTP API is not a stable contract; pin/verify on upgrades.

## Layout

- `index.ts` — plugin definition and tool registration
- `logic.ts` — options, Hardwire HTTP/token/auth client, service operations
- `logic.test.ts`, `plugin.test.ts`, `test-fixtures/fake-hardwire.ts` — tests and fake server
- `scripts/` — `test.sh`, `lab.sh`, `isolated-load.sh`
- `eval/` — `evaluate.sh`, `criteria.md`, `results/`
- `deploy/` — target manifest and deployment notes (no secrets)
- `docs/` — OKF v0.3 documentation bundle
- `EVIDENCE.md` — recorded verification
- `PROJECT.md` — charter, victory criteria, stage, evaluation plan
