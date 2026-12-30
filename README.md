# opencode-hardwire

OpenCode V2 plugin wrapping [Hardwire](https://github.com/Keven-Crick/hardwire)'s local board tools: build, flash, monitor and inspect microcontroller boards from an OpenCode session. It also ships a Desktop GUI half that opens Hardwire's workbench in a session side-panel browser tab, with OpenCode's own composer below the chat.

OpenCode remains the agent. Hardwire supplies the board layer: board cards, build frameworks, firmware artifacts, flashing, serial monitor, virtual boards, pins, logic analyzer, screenshots and debug registers.

## What it does

- Starts a local Hardwire daemon on demand (`hardwire --no-open`), reads the one-time loopback link, exchanges it for a cookie, and sends the required `Origin` header on writes. Generates no credentials and writes nothing outside Hardwire's own data directory.
- Maps each OpenCode session to a Hardwire chat for a chosen board and project folder, reusing an existing matching chat.
- Exposes eight tools plus a bundled OpenCode `hardwire` skill (and reads Hardwire's own built-in hardware skills):

| Tool | Purpose |
| --- | --- |
| `hardwire_status` | Hardwire version, installed/missing board tools, virtual boards ready now, USB devices, active chat |
| `hardwire_open` | Open/reuse a Hardwire chat for the session folder and a virtual board (`board`) or USB device (`device`); returns the board card |
| `hardwire_build` | Build the project (Arduino CLI, PlatformIO, ESP-IDF or Pico SDK); returns artifact id/name/size/hash |
| `hardwire_flash` | Flash an artifact id or relative path to the board; real USB boards require `confirm: true` |
| `hardwire_monitor` | Read serial output for a few seconds, optionally `send` a line or stop on `until` |
| `hardwire_virtual` | Virtual board actions: `pins`, `logic`, `screenshot`, `reset`, `simulate`, `debug` |
| `hardwire_skill` | List Hardwire's built-in hardware know-how skills (`bare-metal`, `sensor-driver`, `github-leapfrog`, `print3d-enclosure`, `reverse-engineering`, `team-scale`), or read one skill/section (with the sections it needs) |
| `hardwire_view` | Fresh single-use local Hardwire UI link (the Desktop GUI plugin opens it with `#workbench` appended) |

- Registers the bundled OpenCode `hardwire` skill at server startup (`ctx.skill.transform`), so sessions loading the plugin see it without a separate skills install. Hardwire's own skill files are read from the Hardwire checkout (`cwd`), the `skillsDir` option, or the Python package named by `command`.
- Registers a server-plugin RPC `opencode.hardwire/view` returning a fresh single-use Hardwire UI link for the Desktop GUI half.
- Ships a Desktop GUI plugin (`gui/`) that opens Hardwire's workbench in a side-panel browser tab of the routed session, once per session, and offers `/hardwire` to open a fresh workbench tab. It is the official browser-contract route (`Contracts.Use("browser")`), so it works for sessions on remote servers too.

## Hardwire workbench tab

The workbench tab shows only Hardwire's workbench: 3D Wiring, Virtual Screen, Build Guide, Hardware Explorer and the serial monitor, while OpenCode keeps its own composer at the bottom of the session. In-page virtual boards (Uno, Pico, ESP32/S3/C3/C6) run in that open page.

The page side needs two small Hardwire edits (`scripts/patch-hardwire.py`, idempotent):

1. `hardwire/static/js/main.js`: when the URL fragment is `#workbench`, adopt a constructed stylesheet that hides Hardwire's agents rail, chat, composer and narrow-screen switcher. A constructed stylesheet is used because Hardwire's CSP (`style-src 'self'`) refuses a script-inserted `<style>` element.
2. `hardwire/server.py`: keep Hardwire's browser cookie in its own store across fresh starts so an already-open tab keeps working after the daemon restarts on its fixed port.

Apply the patch to the Hardwire checkout the server plugin runs:

```bash
python3 scripts/patch-hardwire.py ~/.local/share/hardwire
python3 scripts/patch-hardwire.py ~/.local/share/hardwire --check
```

Without the patch, Hardwire's own **Use the whole width** button still hides the chat and rail for the current page view; reloading the tab returns to the three-column layout.

The Desktop GUI half is installed on the machine running OpenCode Desktop (a window attached to a remote server never loads GUI plugins from that server). On Windows:

```powershell
$script = Join-Path $env:TEMP "install-opencode-hardwire.ps1"
Invoke-WebRequest "https://raw.githubusercontent.com/wink-/opencode-hardwire/main/scripts/install-windows.ps1" -OutFile $script
& $script
```

The installer downloads `gui/plugin.toml` and `gui/init.js` into `%LOCALAPPDATA%\opencode-hardwire\<ref>\gui\` and junctions `%APPDATA%\rune-opencode\plugins\opencode-hardwire` to it. Restart OpenCode Desktop and choose **Enable** when asked; it requests the `embeds` and `server-rpc` capabilities. On macOS/Linux, copy `gui/plugin.toml` and `gui/init.js` into `<data>/plugins/opencode-hardwire/` (`<data>` is `~/Library/Application Support/rune-opencode` on macOS and the app's data directory on Linux) and restart Desktop.

On first load for a session the plugin asks the server RPC for a fresh link, appends `#workbench`, and opens it as a plugin-owned browser tab. It records that it opened the tab in a session store, so later Desktop starts rely on the restored tab (keep the Hardwire daemon running via the RPC, now done on start) instead of opening duplicates. Run `/hardwire` (or the command palette's **Hardwire: open the workbench tab**) to open a fresh tab on demand; it closes its own previous tab first when that tab still belongs to the plugin.

## Headless vs in-page boards

- **QEMU headless boards** (`esp32-c5`, `esp32-c61`, `esp32-h2`, `esp32-p4`) run without a browser once Espressif QEMU is available on Hardwire's `PATH`. Serial, monitor and debug registers/memory work; QEMU has no pins, screen or LED parts.
- **In-page boards** (`uno`, `pico`, `esp32`, `esp32-s3`, `esp32-c3`, `esp32-c6`, etc.) run inside the Hardwire web page. Hardwire refuses to start them when no page has the chat open (`no_page`). Use a QEMU board for headless runs, or keep the workbench tab open.
- **Real USB boards** work through Hardwire's upload tools; `hardwire_flash` requires `confirm: true` for them.
- Renode boards (`STM32F4 Discovery`) work when Renode is installed on Hardwire's `PATH`.

## Requirements

- OpenCode 2.6.7+ with V2 server plugins (tested against 2.6.7 contracts). The GUI half targets Desktop contract 1.22 on 2.6.7.
- Hardwire installed (`uv tool install hardwire` or `hardwire` on `PATH`), or a Hardwire checkout run with `command: ["python3","-m","hardwire"]` and `cwd`; patch it with `scripts/patch-hardwire.py` for the workbench-only tab view.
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
        "port": 8765,                       // fixed port recommended for the restored workbench tab; omitted: Hardwire picks a free port
        "skillsDir": "/optional/hardwire/skills", // omitted: found from cwd (cwd/hardwire/skills) or the Hardwire command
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
- `port` if set must be 1..65535; set a fixed port (Hardwire's usual port is 8765) so a restored browser tab's `http://127.0.0.1:<port>/#workbench` remains its origin across daemon restarts.
- `skillsDir` is the folder with Hardwire's skill `.md` files (`hardwire/skills` in a checkout). Omit it when `cwd` points at the Hardwire checkout; it is only needed for an installed Hardwire whose layout the plugin cannot discover.
- `env` is merged over the plugin process environment for the Hardwire child (use it to put QEMU/arduino-cli/etc. on `PATH`).
- Unknown options and bad types fail closed at plugin load (visible in `/api/plugin` state and server log).
- No token or cookie is logged, returned by a tool, or written to plugin state.

## Install and verify

1. Install Hardwire on the same host as the OpenCode server, run `scripts/patch-hardwire.py <checkout>`, and confirm `hardwire --check` shows tools and virtual boards.
2. Add the plugin entry as above; reload OpenCode (config changes are live, no service restart required for config entries) and check `GET /api/plugin?location[directory]=<dir>` lists `opencode.hardwire` active with RPC `opencode.hardwire/view`.
3. Install the Desktop GUI half with the installer above and enable it. The workbench tab opens in the routed session; `/hardwire` opens it again.
4. In an OpenCode session, call `hardwire_status`, then `hardwire_open` with a board, then `hardwire_build` / `hardwire_flash` / `hardwire_monitor`.
5. Example headless flow: `hardwire_open {board:"esp32-c5"}` → `hardwire_flash {path:"firmware.merged.bin"}` → `hardwire_monitor {seconds:4}`.

## Development

```bash
bash scripts/test.sh         # bun tests (18), Desktop GUI contract/package tests, patch test
bash eval/evaluate.sh        # tests + OKF validation
bash scripts/isolated-load.sh --fail-closed  # disposable OpenCode 2.6.7 load
```

The GUI tests run in Node against a strict mock host that checks every spec/service/context member against the OpenCode 2.6.7 declaration allowlist (`tests/contracts/`). The GUI half cannot run on this Linux worker (no Desktop binary), so its live check is separate.

`EVIDENCE.md` records the live Hardwire 1.1.19 verification (real daemon, real QEMU ESP32-C5 headless run, real AVR Uno build, `#workbench` page in the OpenCode browser) and the 1.1.22 upgrade check.

## Limitations

- In-page virtual boards need the Hardwire workbench page open; the plugin opens a tab but a closed tab stops them until `/hardwire` is run again.
- The `#workbench` only layout needs the patched Hardwire checkout (see above).
- Auto-open happens once per session; on later Desktop starts the saved browser tab is reused. `/hardwire` opens a fresh tab (and may add a second tab if the previous one is still open after user interaction took over its handle).
- Hardwire's `/api/run` can block up to 50 s per call; long builds are polled with `wait`, bounded by `jobTimeoutMs` (default 5 min).
- The plugin keeps one Hardwire daemon per plugin instance and kills it on unload; a daemon started separately is not adopted.
- Tool output is JSON text, capped at `maxOutputChars`; screenshot images inside JSON can be truncated; use the Hardwire page for full visuals.
- Hardwire is alpha and its HTTP API is not a stable contract; pin/verify on upgrades.

## Layout

- `index.ts` — server plugin definition, tools and the `opencode.hardwire/view` RPC
- `logic.ts` — options, Hardwire HTTP/token/auth client, service operations
- `logic.test.ts`, `plugin.test.ts`, `test-fixtures/fake-hardwire.ts` — server tests and fake server
- `gui/plugin.toml`, `gui/init.js` — Desktop GUI plugin (browser contract, workbench link hash, `/hardwire` command)
- `skill.ts` — bundled OpenCode `hardwire` skill content (registered by the server plugin)
- `hardwire-skills.ts` — locates and reads Hardwire's built-in hardware skills for `hardwire_skill`
- `scripts/` — `test.sh`, `lab.sh`, `isolated-load.sh`, `patch-hardwire.py`, `install-windows.ps1`, `upstream-watch.py` (upstream Keven-Crick/hardwire release/API/patch-target watcher)
- `tests/` — GUI/package/patch tests, contract allowlist and schema
- `eval/` — `evaluate.sh`, `criteria.md`, `results/`
- `deploy/` — target manifest and deployment notes (no secrets)
- `docs/` — OKF v0.3 documentation bundle
- `EVIDENCE.md` — recorded verification
- `PROJECT.md` — charter, victory criteria, stage, evaluation plan


## Keeping up with upstream Hardwire

`python3 scripts/upstream-watch.py` checks the latest Keven-Crick/hardwire release, the watched files this plugin depends on (`api-contract.json`, `server.py`, `static/js/main.js`, `static/css/shell.css`, `skills.py`), the skills listing and whether the patch patterns still exist. It writes snapshots, diffs and `latest-report.md` under `~/lab/operations/hardwire-watch/` (public data only, never committed) and exits 0 for OK or CHANGED, 1 for FAILED. A daily lab automation reviews the report and updates the pinned Hardwire copy (1.1.22 at present) when the change is compatible.
