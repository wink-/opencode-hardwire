#!/usr/bin/env bash
# Automated tests for opencode-hardwire: server plugin (Bun) and Desktop GUI plugin (Node).
set -euo pipefail
cd "$(dirname "$0")/.."
command -v bun >/dev/null 2>&1 || { echo "FAIL: bun is not on PATH" >&2; exit 1; }
bun test
NODE="$(command -v node 2>/dev/null || true)"
if [[ -z "$NODE" && -x "$HOME/.local/bin/node" ]]; then NODE="$HOME/.local/bin/node"; fi
if [[ -z "$NODE" ]]; then echo "FAIL: node is not on PATH" >&2; exit 1; fi
"$NODE" tests/test-package.mjs
"$NODE" tests/test-gui.mjs
"$NODE" tests/test-patch.mjs
