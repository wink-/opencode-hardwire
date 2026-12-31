#!/usr/bin/env python3
"""Patch an installed Hardwire checkout (verified on 1.1.19, 1.1.22 and 1.1.28) for the opencode-hardwire workbench tab.

Two small edits, idempotent:

1. `hardwire/static/js/main.js`: when the page URL fragment is `#workbench`, adopt a
   constructed stylesheet that hides Hardwire's own rail, chat, composer and narrow-screen
   switcher and shows only the workbench (3D Wiring, Virtual Screen, Build Guide, Hardware
   Explorer, serial monitor). Constructed stylesheets are used because Hardwire's CSP
   (`style-src 'self'`) refuses a <style> element inserted by script.
2. `hardwire/server.py`: keep the browser cookie in Hardwire's own store across fresh starts,
   so an already-open browser tab keeps working after the daemon restarts on its fixed port.

Usage: patch-hardwire.py <hardwire-checkout> [--check]
Exit 0 when both patches are present or applied; 1 when the expected source is absent.
"""
from __future__ import annotations

import pathlib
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

COOKIE_OLD = '        self.cookie, self.token = before.get("cookie") or secrets.token_urlsafe(32), secrets.token_urlsafe(24)\n'
COOKIE_NEW = '''        saved_cookie = self.store.get("browser_cookie")
        if not saved_cookie:
            saved_cookie = self.store.put("browser_cookie", secrets.token_urlsafe(32))
        self.cookie, self.token = before.get("cookie") or saved_cookie, secrets.token_urlsafe(24)
'''


def patch_main(path: pathlib.Path, check: bool) -> tuple[bool, str]:
    text = path.read_text()
    if MARK in text:
        return True, "already patched"
    if "connect();" not in text:
        return False, "expected connect(); not found"
    at = text.rfind("connect();")
    updated = text[:at] + MAIN_SNIPPET.lstrip("\n") + "\n" + text[at:]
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
