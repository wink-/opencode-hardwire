# Evidence — opencode-hardwire

## Automated tests (2026-12-30)

- `bun test`: 16 pass / 0 fail / 179 expect() calls across `logic.test.ts` (options, error formatting, fake Hardwire server auth/cookie/Origin, status/browser link, open/reuse, build/flash/monitor/virtual, real-board confirm gate, slow job wait polling, start failures, timeout, dispose) and `plugin.test.ts` (mock OpenCode plugin context, seven tools, folder resolution, device flows, fail-closed option validation).
- `bash scripts/isolated-load.sh --fail-closed`: PASS against disposable OpenCode 2.6.7 server:
  - valid config: plugin `opencode.hardwire` active; log `[hardwire] active tools=7 listed=true managed=on`
  - invalid config `{port:"nope"}`: plugin status `failed`, server kept running, load rejected `port must be an integer from 1 to 65535`.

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

## Not verified / limitations

- In-page virtual boards (Uno/Pico/ESP32/S3/C3/C6) were not exercised through the plugin because they require an open Hardwire page; their `no_page` refusal path is tested via the fake server and documented.
- Real USB flashing/monitor and Renode boards were not exercised (no hardware/Renode installed); confirmation gate is unit tested.
- Long-running jobs beyond the 50 s Hardwire call budget use `wait` polling; the fake server covers running→done transitions, not a multi-minute real build.
