// Tests scripts/patch-hardwire.py against a minimal fake Hardwire checkout: applies both
// patches, is idempotent, reports missing expected sources, and never edits a patched file twice.

import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const script = join(root, "scripts/patch-hardwire.py")
const dir = mkdtempSync(join(tmpdir(), "hardwire-patch-"))
try {
  mkdirSync(join(dir, "hardwire/static/js"), { recursive: true })
  const mainPath = join(dir, "hardwire/static/js/main.js")
  const serverPath = join(dir, "hardwire/server.py")
  writeFileSync(mainPath, "const app = {};\nwatch('sessions session', () => {});\nconnect();\n")
  writeFileSync(
    serverPath,
    'class App:\n    def __init__(self):\n        before = {}\n        self.cookie, self.token = before.get("cookie") or secrets.token_urlsafe(32), secrets.token_urlsafe(24)\n',
  )

  const run = (...args) => spawnSync("python3", [script, dir, ...args], { encoding: "utf8" })
  let result = run("--check")
  assert.notEqual(result.status, 0, "--check reports an unpatched checkout")
  assert.match(result.stdout, /main\.js: would apply/)
  assert.match(result.stdout, /server\.py: would apply/)
  assert.equal(readFileSync(mainPath, "utf8").includes("#workbench"), false, "--check does not write")

  result = run()
  assert.equal(result.status, 0, result.stderr || result.stdout)
  assert.match(result.stdout, /main\.js: applied/)
  assert.match(result.stdout, /server\.py: applied/)
  const main = readFileSync(mainPath, "utf8")
  const server = readFileSync(serverPath, "utf8")
  assert.match(main, /opencode-hardwire: #workbench/)
  assert.match(main, /location\.hash === '#workbench'/)
  assert.match(main, /new CSSStyleSheet\(\)/)
  assert.match(main, /document\.adoptedStyleSheets/)
  assert.match(main, /\.rail, \.gutter, \.chat, \.phone-bar \{ display: none !important; \}/)
  assert.ok(main.lastIndexOf("connect();") > main.indexOf("workbenchSheet"), "patched block sits before connect()")
  assert.match(server, /browser_cookie/)
  assert.match(server, /before\.get\("cookie"\) or saved_cookie/)

  const mainOnce = readFileSync(mainPath, "utf8")
  const serverOnce = readFileSync(serverPath, "utf8")
  result = run()
  assert.equal(result.status, 0, result.stderr || result.stdout)
  assert.match(result.stdout, /main\.js: already patched/)
  assert.match(result.stdout, /server\.py: already patched/)
  assert.equal(readFileSync(mainPath, "utf8"), mainOnce, "idempotent main.js")
  assert.equal(readFileSync(serverPath, "utf8"), serverOnce, "idempotent server.py")

  writeFileSync(mainPath, "no connect call here;\n")
  result = run("--check")
  assert.equal(result.status, 1)
  assert.match(result.stdout, /main\.js: expected connect\(\); not found/)
  console.log("patch tests passed (patch-hardwire.py applies, checks, is idempotent, and refuses unexpected source)")
} finally {
  rmSync(dir, { recursive: true, force: true })
}
