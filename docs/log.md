# Documentation Update Log

## 2026-12-30
* **Update**: Added the Desktop GUI half (`gui/plugin.toml`, `gui/init.js`): browser-contract workbench tab with `#workbench`, session store auto-open flag, `/hardwire` command; server RPC `opencode.hardwire/view`; Hardwire patch script (`scripts/patch-hardwire.py`: `#workbench` adopted stylesheet + persistent browser cookie), Windows installer, and GUI/package/patch tests. Recorded D8/D9 and live `#workbench` page verification.
* **Update**: Live Hardwire 1.1.19 headless verification and PASS evaluation recorded (`eval/results/20261230T152625Z.log`); stage evaluated.
* **Creation**: Initialized the documentation bundle for opencode-hardwire.
* **Update**: Added architecture (managed loopback daemon, token/cookie/origin auth, session-to-chat mapping, six tools, job polling, headless QEMU vs in-page boards) and decision records D1–D7.
