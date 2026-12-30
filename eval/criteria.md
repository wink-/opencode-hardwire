# Evaluation Criteria — opencode-hardwire

## Objective gate

Passing `eval/evaluate.sh` (exit 0) is required for promotion. It runs the Bun suite (options, fake Hardwire server auth/cookie/Origin, all six tool paths, real-board confirmation, slow-job polling, start failures, dispose, plugin wiring) and validates the OKF docs. Record the result under `eval/results/` and in the registry via `lab eval`.

`scripts/isolated-load.sh --fail-closed` loads the plugin in a disposable OpenCode 2.6.7 server: valid config active with eight tools listed; invalid options fail closed. `EVIDENCE.md` records the live Hardwire 1.1.19 headless run.

## Judgment rubric

Score each applicable criterion from 0 (poor) to 2 (strong).

| Criterion | Weight | Score (0-2) | Notes |
| --- | --- | --- | --- |
| Clarity of purpose and scope | 1 | 2 | Thin OpenCode plugin wrapping Hardwire's local API; explicit non-goals (no Hardwire port/agent loop, no browser driving, no tool installs). |
| Correctness and reliability | 2 | 2 | Real token/cookie/Origin semantics tested against a fake Hardwire process; live Hardwire 1.1.19 run built an Uno hex, flashed an ESP32-C5 QEMU image, monitored serial ticks and read debug registers (and the 1.1.22 upgrade was checked); start failures/timeouts/dispose covered. |
| Usability / design quality | 1 | 2 | Six tools with clear schemas, board readiness lookup, chat reuse per session/folder, concise errors with install hints, hardwire_status for discovery. |
| Maintainability and docs | 1 | 2 | logic.ts/index.ts small and typed; README, OKF architecture/decisions, EVIDENCE and criteria kept current; 16 tests. |
| Deployment and rollback readiness | 2 | 2 | Local plugin entry in opencode.json; config reload; remove entry to roll back; no secrets/state stored; Hardwire daemon owned and stopped on unload. |

## Verdict

- [x] Pass — ready to promote
- [ ] Needs work — return to `lab`

Reviewer: Oracle (independent review + live verification)
Date: 2026-12-30
Evidence links: `eval/results/`, `EVIDENCE.md`, `scripts/isolated-load.sh`
