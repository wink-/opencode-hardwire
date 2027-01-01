// Tests scripts/patch-hardwire.py against minimal fake Hardwire checkouts: a 1.1.x-shaped page
// (both patches apply, idempotent, unexpected source refused) and a 1.2.0-shaped page that answers
// #workbench itself (nothing injected into main.js, only the cookie patch applies, --check passes).

import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const script = join(root, "scripts/patch-hardwire.py")
const run = (dir, ...args) => spawnSync("python3", [script, dir, ...args], { encoding: "utf8" })
const SERVER = 'class App:\n    def __init__(self):\n        before = {}\n        self.cookie, self.token = before.get("cookie") or secrets.token_urlsafe(32), secrets.token_urlsafe(24)\n'
const SKIPPED = /main\.js: native #workbench present; injection skipped/
let legacyPatchedMain = ""

// Hardwire 1.1.x: the page does not know #workbench; both patches are needed.
const dir = mkdtempSync(join(tmpdir(), "hardwire-patch-"))
try {
  mkdirSync(join(dir, "hardwire/static/js"), { recursive: true })
  const mainPath = join(dir, "hardwire/static/js/main.js")
  const serverPath = join(dir, "hardwire/server.py")
  writeFileSync(mainPath, "const app = {};\nwatch('sessions session', () => {});\nconnect();\n")
  writeFileSync(serverPath, SERVER)

  let result = run(dir, "--check")
  assert.notEqual(result.status, 0, "--check reports an unpatched checkout")
  assert.match(result.stdout, /main\.js: would apply/)
  assert.match(result.stdout, /server\.py: would apply/)
  assert.equal(readFileSync(mainPath, "utf8").includes("#workbench"), false, "--check does not write")

  result = run(dir)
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
  result = run(dir)
  assert.equal(result.status, 0, result.stderr || result.stdout)
  assert.match(result.stdout, /main\.js: already patched/)
  assert.match(result.stdout, /server\.py: already patched/)
  assert.equal(readFileSync(mainPath, "utf8"), mainOnce, "idempotent main.js")
  assert.equal(readFileSync(serverPath, "utf8"), serverOnce, "idempotent server.py")
  legacyPatchedMain = mainOnce

  writeFileSync(mainPath, "no connect call here;\n")
  result = run(dir, "--check")
  assert.equal(result.status, 1)
  assert.match(result.stdout, /main\.js: expected connect\(\); not found/)
  console.log("patch tests passed (1.1.x: patch-hardwire.py applies, checks, is idempotent, and refuses unexpected source)")
} finally {
  rmSync(dir, { recursive: true, force: true })
}

// Hardwire 1.2.0: dock() answers #workbench itself and shell.css hides all but .work.
const native = mkdtempSync(join(tmpdir(), "hardwire-patch-native-"))
try {
  mkdirSync(join(native, "hardwire/static/js"), { recursive: true })
  mkdirSync(join(native, "hardwire/static/css"), { recursive: true })
  const mainPath = join(native, "hardwire/static/js/main.js")
  const cssPath = join(native, "hardwire/static/css/shell.css")
  const serverPath = join(native, "hardwire/server.py")
  const HASH_CHECK = "const isWanted = location.hash === '#workbench';"
  const mainSource = [
    "// With #workbench in the address there is only the workbench, for a window beside an editor.",
    "function dock() {",
    "  const waiting = sessions.filter((session) => session.status === 'needs_you');",
    `  ${HASH_CHECK}`,
    "  const mode = isWanted && !waiting.length && state.online !== false ? 'workbench' : 'all';",
    "  Object.assign(app.dataset, { mode });",
    "}",
    "connect();",
    "",
  ].join("\n")
  const cssSource = [
    "/* ---- Only the workbench, at every width: #workbench in the address ---- */",
    "@media screen {",
    '  .app[data-mode="workbench"] > :not(.work),',
    '  .app[data-mode="workbench"] .work-head .icon-button {',
    "    display: none;",
    "  }",
    '  .app[data-mode="workbench"] > .work {',
    "    flex: 1;",
    "    min-width: 0;",
    "  }",
    "}",
    "",
  ].join("\n")
  writeFileSync(mainPath, mainSource)
  writeFileSync(cssPath, cssSource)
  writeFileSync(serverPath, SERVER)
  const untouched = () =>
    assert.ok(readFileSync(mainPath).equals(Buffer.from(mainSource)), "native main.js stays byte-identical")

  let result = run(native, "--check")
  assert.equal(result.status, 1, "--check still wants the cookie patch on a native checkout")
  assert.match(result.stdout, SKIPPED)
  assert.match(result.stdout, /server\.py: would apply/)
  assert.ok(readFileSync(mainPath).equals(Buffer.from(mainSource)), "--check does not write")

  result = run(native)
  assert.equal(result.status, 0, result.stderr || result.stdout)
  assert.match(result.stdout, SKIPPED)
  assert.match(result.stdout, /server\.py: applied/)
  untouched()
  assert.ok(readFileSync(cssPath).equals(Buffer.from(cssSource)), "shell.css is not touched")
  assert.match(readFileSync(serverPath, "utf8"), /before\.get\("cookie"\) or saved_cookie/)

  result = run(native, "--check")
  assert.equal(result.status, 0, "patched native checkout passes --check: " + result.stdout)
  assert.match(result.stdout, SKIPPED)
  assert.match(result.stdout, /server\.py: already patched/)
  untouched()

  // Either signal alone is enough: the hash check with other quotes and no CSS file, or the CSS
  // rules with a main.js that no longer spells the check out.
  rmSync(cssPath)
  writeFileSync(mainPath, mainSource.replace(/'#workbench'/, '"#workbench"'))
  result = run(native)
  assert.equal(result.status, 0, result.stderr || result.stdout)
  assert.match(result.stdout, SKIPPED)
  writeFileSync(cssPath, cssSource)
  writeFileSync(mainPath, "const mode = 'workbench';\nconnect();\n")
  result = run(native)
  assert.equal(result.status, 0, result.stderr || result.stdout)
  assert.match(result.stdout, SKIPPED)
  assert.equal(readFileSync(mainPath, "utf8"), "const mode = 'workbench';\nconnect();\n", "CSS-only signal: nothing injected")

  // An injected block left in a native checkout would defeat Hardwire's fallback: refuse it.
  writeFileSync(mainPath, legacyPatchedMain.replace("connect();", `${HASH_CHECK}\nconnect();`))
  result = run(native, "--check")
  assert.equal(result.status, 1, "--check refuses an injected block on a native checkout")
  assert.match(result.stdout, /main\.js: native #workbench present but the injected block is still in main\.js/)
  result = run(native)
  assert.equal(result.status, 1)
  assert.match(result.stdout, /native #workbench present but the injected block is still in main\.js/)
  console.log("patch tests passed (1.2.0: native #workbench detected, main.js untouched, cookie patch applied, --check exit 0)")
} finally {
  rmSync(native, { recursive: true, force: true })
}
