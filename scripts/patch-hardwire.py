#!/usr/bin/env python3
"""Patch an installed Hardwire checkout for the opencode-hardwire workbench tab.

Verified on Hardwire 1.1.19, 1.1.22, 1.1.28, 1.2.0, 1.2.1 and 1.4.1. Two small edits, idempotent:

1. `hardwire/static/js/main.js` (Hardwire before 1.2.0 only): when the page URL fragment is
   `#workbench`, adopt a constructed stylesheet that hides Hardwire's own rail, chat, composer and
   narrow-screen switcher and shows only the workbench (3D Wiring, Virtual Screen, Build Guide,
   Hardware Explorer, serial monitor). Constructed stylesheets are used because Hardwire's CSP
   (`style-src 'self'`) refuses a <style> element inserted by script.
   Hardwire 1.2.0 and later answer `#workbench` themselves: `main.js` sets `data-mode="workbench"`
   when the fragment is `#workbench`, the server is online and no session needs the user, and
   `shell.css` hides everything but the workbench; otherwise the page shows the full layout again
   (a question from an agent, the server offline). On such a checkout nothing is injected, so that
   fallback keeps working: the script reports `native #workbench present; injection skipped`.
2. `hardwire/server.py` (all verified versions): keep the browser cookie in Hardwire's own store
   across fresh starts, so an already-open browser tab keeps working after the daemon restarts on
   its fixed port.

Usage: patch-hardwire.py <hardwire-checkout> [--check]
Exit 0 when both patches are present, applied, or not needed; 1 when the expected source is absent
or an injected block is still in a checkout that has the native mode.
"""
from __future__ import annotations

import pathlib
import re
import sys

MARK = "opencode-hardwire: #workbench"
MAIN_SNIPPET = """
// opencode-hardwire: #workbench opens the workbench alone (3D Wiring, Virtual Screen, Build
// Guide, Hardware Explorer, serial monitor), hiding the agents rail, chat, composer and phone
// switcher. A constructed stylesheet is used because the page's CSP refuses inline <style>.
if (location.hash === '#workbench') {
  app.dataset.rail = 'closed';
  app.dataset.work = 'wide';
  const workbenchSheet = new CSSStyleSheet();
  workbenchSheet.replaceSync(
    '.rail, .gutter, .chat, .phone-bar { display: none !important; } ' +
      '.app { display: flex !important; flex-direction: row !important; width: 100vw !important; height: 100dvh !important; overflow: hidden !important; } ' +
      '.work { display: flex !important; flex-direction: column !important; flex: 1 1 auto !important; width: 100% !important; max-width: none !important; min-width: 0 !important; min-height: 0 !important; height: 100dvh !important; } ' +
      '.work-head { display: flex !important; } .work-head .icon-button { display: none !important; }',
  );
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, workbenchSheet];
}
"""
INJECTED = MAIN_SNIPPET.lstrip("\n") + "\n"  # exactly what patch_main inserts before connect();

# Hardwire 1.2.0+ reads the fragment itself and hides everything but the workbench in CSS. Either
# signal means the page owns #workbench (quote style is not relied on; the CSS file is optional).
NATIVE_JS = re.compile(r"""location\.hash\s*===?\s*['"`]#workbench['"`]""")
NATIVE_CSS = re.compile(r"""data-mode\s*=\s*['"]?workbench\b""")

COOKIE_OLD = '        self.cookie, self.token = before.get("cookie") or secrets.token_urlsafe(32), secrets.token_urlsafe(24)\n'
COOKIE_NEW = '''        saved_cookie = self.store.get("browser_cookie")
        if not saved_cookie:
            saved_cookie = self.store.put("browser_cookie", secrets.token_urlsafe(32))
        self.cookie, self.token = before.get("cookie") or saved_cookie, secrets.token_urlsafe(24)
'''


def native_workbench(main_text: str, css_path: pathlib.Path) -> bool:
    if NATIVE_JS.search(main_text):
        return True
    try:
        return bool(NATIVE_CSS.search(css_path.read_text()))
    except OSError:
        return False


def patch_main(path: pathlib.Path, check: bool) -> tuple[bool, str]:
    text = path.read_text()
    # Our own injected block tests location.hash too, so it is left out of the probe.
    if native_workbench(text.replace(INJECTED, ""), path.parent.parent / "css" / "shell.css"):
        if MARK in text:
            # The unconditional sheet would hide Hardwire's questions and offline message for good.
            return False, "native #workbench present but the injected block is still in main.js; reinstall Hardwire to drop it"
        return True, "native #workbench present; injection skipped"
    if MARK in text:
        return True, "already patched"
    if "connect();" not in text:
        return False, "expected connect(); not found"
    at = text.rfind("connect();")
    updated = text[:at] + INJECTED + text[at:]
    if not check:
        path.write_text(updated)
    return True, "applied" if not check else "would apply"


def patch_server(path: pathlib.Path, check: bool) -> tuple[bool, str]:
    text = path.read_text()
    if "browser_cookie" in text:
        return True, "already patched"
    if COOKIE_OLD not in text:
        return False, "expected cookie line not found"
    updated = text.replace(COOKIE_OLD, COOKIE_NEW, 1)
    if not check:
        path.write_text(updated)
    return True, "applied" if not check else "would apply"


def main(argv: list[str]) -> int:
    args = [a for a in argv[1:] if a != "--check"]
    check = "--check" in argv[1:]
    if len(args) != 1:
        print(__doc__.strip().splitlines()[0], file=sys.stderr)
        print("usage: patch-hardwire.py <hardwire-checkout> [--check]", file=sys.stderr)
        return 2
    root = pathlib.Path(args[0]).expanduser().resolve()
    main_js = root / "hardwire/static/js/main.js"
    server_py = root / "hardwire/server.py"
    ok = True
    pending = False
    for label, path, fn in (("main.js", main_js, patch_main), ("server.py", server_py, patch_server)):
        if not path.is_file():
            print(f"MISSING {path}")
            ok = False
            continue
        done, message = fn(path, check)
        print(f"{label}: {message}")
        ok = ok and done
        if message == "would apply":
            pending = True
    if not ok:
        return 1
    if check and pending:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
