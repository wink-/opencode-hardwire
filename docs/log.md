# Documentation Update Log

## 2026-12-31
* **Update**: Opt-in only (0.2.1): the Desktop GUI half no longer opens the workbench tab when a session loads or Desktop starts; `/hardwire` (palette or slash) opens it, closing the plugin's previous own tab first. A restored tab keeps working on the fixed port with the persisted cookie. Tests assert that loading, routing changes and the browser becoming ready make no RPC and open nothing.
* **Update**: Upstream Hardwire 1.1.28 upgrade check: the watched API contract change is additive (`logic` gains an optional `vcd` capture argument and two optional return fields) and the `sensor-driver` skill changed in content only; `server.py`, `main.js`, `shell.css` and `skills.py` are unchanged, both patches apply. Live install moved from patched 1.1.22 to patched 1.1.28 (pin updated; watcher Status OK). Fake-Hardwire fixture and assertions now report 1.1.28.

## 2026-12-30
* **Update**: Added `scripts/upstream-watch.py` (Keven-Crick/hardwire release + watched files + patch-pattern checks, snapshots/diffs under lab operations) and bumped the live Hardwire checkout and documented pin to 1.1.22 (patch re-applied; no breaking changes since 1.1.19).
* **Update**: Added the bundled OpenCode `hardwire` skill (`skill.ts`, registered with `ctx.skill.transform`), the `hardwire_skill` tool and `hardwire-skills.ts` parser/locator for Hardwire's built-in skills (`bare-metal`, `sensor-driver`, `github-leapfrog`, `print3d-enclosure`, `reverse-engineering`, `team-scale`), plus `skillsDir` option; recorded D10 and live skill/skill-tool verification.
* **Update**: Added the Desktop GUI half (`gui/plugin.toml`, `gui/init.js`): browser-contract workbench tab with `#workbench`, session store auto-open flag, `/hardwire` command; server RPC `opencode.hardwire/view`; Hardwire patch script (`scripts/patch-hardwire.py`: `#workbench` adopted stylesheet + persistent browser cookie), Windows installer, and GUI/package/patch tests. Recorded D8/D9 and live `#workbench` page verification.
* **Update**: Live Hardwire 1.1.19 headless verification and PASS evaluation recorded (`eval/results/20261230T152625Z.log`); stage evaluated.
* **Creation**: Initialized the documentation bundle for opencode-hardwire.
* **Update**: Added architecture (managed loopback daemon, token/cookie/origin auth, session-to-chat mapping, six tools, job polling, headless QEMU vs in-page boards) and decision records D1–D7.
