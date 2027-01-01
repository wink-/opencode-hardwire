#!/usr/bin/env python3
"""Watch upstream Keven-Crick/hardwire for changes that affect opencode-hardwire.

Fetches the latest GitHub release plus the files this plugin cares about (the HTTP API
contract, Hardwire's server auth/cookie line, the static layout that the #workbench patch
targets, the shell CSS and the skills format), stores snapshots under
~/lab/operations/hardwire-watch/, diffs against the last snapshot, checks that the patch
patterns still exist (or that Hardwire answers #workbench itself, as 1.2.0 and later do), and
writes latest-report.md for the daily Oracle review automation.

Public data only; never commits snapshots or diffs to Git. Exits 0 with Status OK or
Status CHANGED; exits 1 with Status FAILED when a source cannot be fetched.
"""
from __future__ import annotations

import argparse
import difflib
import hashlib
import json
import re
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

REPO = "Keven-Crick/hardwire"
DEFAULT_ROOT = Path.home() / "lab" / "operations" / "hardwire-watch"
TIMEOUT = 30
USER_AGENT = "oracle-lab-hardwire-watch/1.0 (+https://github.com/wink-/opencode-hardwire)"

WATCH_FILES = [
    "hardwire/contracts/api-contract.json",
    "hardwire/server.py",
    "hardwire/static/js/main.js",
    "hardwire/static/css/shell.css",
    "hardwire/skills.py",
]
PATCH_TARGETS = ["hardwire/static/js/main.js", "hardwire/server.py"]
MAIN_MARK = "opencode-hardwire: #workbench"
COOKIE_OLD = '        self.cookie, self.token = before.get("cookie") or secrets.token_urlsafe(32), secrets.token_urlsafe(24)\n'
# Native #workbench (Hardwire 1.2.0+): the same two signals scripts/patch-hardwire.py uses.
NATIVE_JS = re.compile(r"""location\.hash\s*===?\s*['"`]#workbench['"`]""")
NATIVE_CSS = re.compile(r"""data-mode\s*=\s*['"]?workbench\b""")


def utcnow() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def stamp_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def fetch(url: str, headers: dict[str, str] | None = None) -> tuple[int, bytes, str]:
    hdrs = {"User-Agent": USER_AGENT, "Accept": "application/vnd.github+json"}
    if headers:
        hdrs.update(headers)
    import os

    token = os.environ.get("GITHUB_TOKEN")
    if token and "api.github.com" in url:
        hdrs["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, headers=hdrs)
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as response:
            status = getattr(response, "status", 200)
            return int(status), response.read(), response.headers.get("Content-Type", "")
    except urllib.error.HTTPError as exc:
        body = b""
        try:
            body = exc.read()
        finally:
            exc.close()
        raise RuntimeError(f"HTTP {exc.code} for {url}: {body[:200].decode('utf-8', 'replace')}") from exc


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Watch Keven-Crick/hardwire for upstream changes.")
    parser.add_argument("--root", type=Path, default=DEFAULT_ROOT, help="operations directory")
    parser.add_argument("--pinned", default=None, help="pinned Hardwire version (default: <root>/pinned.txt)")
    return parser.parse_args(argv)


def main(argv: list[str]) -> int:
    args = parse_args(argv)
    root: Path = args.root
    snapshots = root / "snapshots"
    diffs = root / "diffs"
    root.mkdir(parents=True, exist_ok=True)
    snapshots.mkdir(exist_ok=True)
    diffs.mkdir(exist_ok=True)
    state_path = root / "state.json"
    pinned_path = root / "pinned.txt"
    now = utcnow()
    stamp = stamp_now()
    prev = json.loads(state_path.read_text()) if state_path.exists() else {}
    pinned = (args.pinned or (pinned_path.read_text().strip() if pinned_path.exists() else "") or "unknown").lstrip("v")

    changes: list[str] = []
    diff_paths: list[str] = []
    patch_notes: list[str] = []
    try:
        status, release_raw, _ = fetch(f"https://api.github.com/repos/{REPO}/releases/latest")
        release = json.loads(release_raw.decode("utf-8"))
        tag = str(release.get("tag_name") or "").strip()
        if not tag:
            raise RuntimeError("latest release has no tag_name")
        latest = tag.lstrip("v")
        published = release.get("published_at") or ""
        release_name = release.get("name") or ""
        release_url = release.get("html_url") or f"https://github.com/{REPO}/releases/tag/{tag}"
        release_body = release.get("body") or ""

        file_data: dict[str, bytes] = {}
        for path in WATCH_FILES:
            url = f"https://raw.githubusercontent.com/{REPO}/{tag}/{path}"
            _, body, _ = fetch(url)
            file_data[path] = body

        skills: list[dict[str, object]] = []
        try:
            _, listing_raw, _ = fetch(f"https://api.github.com/repos/{REPO}/contents/hardwire/skills?ref={tag}")
            listing = json.loads(listing_raw.decode("utf-8"))
            for item in sorted(listing, key=lambda row: str(row.get("name", ""))):
                if item.get("type") == "file" and str(item.get("name", "")).endswith(".md"):
                    skills.append({"name": item.get("name"), "sha256": (item.get("sha") or "")})
        except Exception as exc:  # skills listing is useful but not fatal
            skills = []
            patch_notes.append(f"skills listing fetch failed: {exc}")

        tag_snap = snapshots / tag
        tag_snap.mkdir(parents=True, exist_ok=True)
        digests: dict[str, str] = {}
        for path, body in file_data.items():
            (tag_snap / Path(path).name).write_bytes(body)
            digests[path] = sha256(body)
        (tag_snap / "skills.json").write_text(json.dumps(skills, indent=1) + "\n")

        prev_tag = prev.get("last_tag")
        prev_files: dict[str, str] = prev.get("files") or {}
        prev_skills = prev.get("skills") or []
        if latest != pinned:
            changes.append(f"pinned version {pinned} != latest release {latest}")
        if prev_tag and prev_tag != tag:
            changes.append(f"new release tag {tag} (previous {prev_tag})")
        if not prev_tag:
            changes.append(f"first snapshot of latest release {tag}")
        for path, digest in digests.items():
            if prev_tag and prev_files.get(path) and prev_files[path] != digest:
                changes.append(f"{path} changed")
                old_file = snapshots / prev_tag / Path(path).name
                old_text = old_file.read_text(errors="replace").splitlines() if old_file.exists() else []
                new_text = file_data[path].decode("utf-8", "replace").splitlines()
                diff = "\n".join(difflib.unified_diff(old_text, new_text, fromfile=f"{prev_tag}/{path}", tofile=f"{tag}/{path}", lineterm=""))
                diff_path = diffs / f"{stamp}-{Path(path).name}.diff"
                diff_path.write_text(diff + "\n")
                diff_paths.append(str(diff_path))
            elif not prev_tag:
                changes.append(f"{path} snapshot ({digest[:12]})")
        if prev_tag and prev_skills and skills:
            old_map = {str(x.get("name")): x.get("sha256") for x in prev_skills}
            new_map = {str(x.get("name")): x.get("sha256") for x in skills}
            for name in sorted(set(old_map) | set(new_map)):
                if old_map.get(name) != new_map.get(name):
                    changes.append(f"skill {name} changed" if name in old_map and name in new_map else (f"skill {name} added" if name in new_map else f"skill {name} removed"))

        # Patch precondition checks (does not modify anything).
        main_text = file_data["hardwire/static/js/main.js"].decode("utf-8", "replace")
        css_text = file_data["hardwire/static/css/shell.css"].decode("utf-8", "replace")
        server_text = file_data["hardwire/server.py"].decode("utf-8", "replace")
        native = bool(NATIVE_JS.search(main_text) or NATIVE_CSS.search(css_text))  # 1.2.0+: nothing to inject
        main_ok = MAIN_MARK in main_text or native or "connect();" in main_text
        server_ok = "browser_cookie" in server_text or COOKIE_OLD in server_text
        if MAIN_MARK in main_text:
            main_state = "already patched"
        elif native:
            main_state = "native #workbench present"
        elif "connect();" in main_text:
            main_state = "patch pattern present"
        else:
            main_state = "PATCH PATTERN MISSING - review"
        patch_notes.append(f"hardwire/static/js/main.js: {main_state}")
        patch_notes.append(f"hardwire/server.py: {'already patched' if 'browser_cookie' in server_text else ('patch pattern present' if server_ok else 'PATCH PATTERN MISSING - review')}")
        if not main_ok or not server_ok:
            changes.append("patch target pattern needs review")

        changed = bool(changes)
        status_line = "CHANGED" if changed else "OK"
        report = [
            "# Hardwire upstream watch",
            "",
            f"- Checked: {now}",
            f"- Status: {status_line}",
            f"- Pinned (opencode-hardwire): {pinned}",
            f"- Latest release: {tag}" + (f" ({release_name})" if release_name else ""),
            f"- Published: {published}",
            f"- Release URL: {release_url}",
            f"- Snapshot: {tag_snap}",
            "",
            "## Changed",
            "",
        ]
        report.extend(f"- {change}" for change in changes)
        if not changes:
            report.append("- Nothing changed.")
        report.extend(["", "## Patch targets", ""])
        report.extend(f"- {note}" for note in patch_notes)
        report.extend(["", "## Watched files (sha256)", ""])
        report.extend(f"- `{path}` `{digest}`" for path, digest in digests.items())
        report.extend(["", "## Skills", ""])
        if skills:
            report.extend(f"- `{item.get('name')}` `{str(item.get('sha256'))[:12]}`" for item in skills)
        else:
            report.append("- (no skills listing)")
        report.extend(["", "## Release notes", "", release_body.strip()[:6000] if release_body.strip() else "(empty)", ""])
        if diff_paths:
            report.extend(["## Diffs", "", *(f"- {path}" for path in diff_paths), ""])
        (root / "latest-report.md").write_text("\n".join(report))

        state = {
            "pinned": pinned,
            "last_tag": tag,
            "latest_version": latest,
            "last_checked": now,
            "last_published": published,
            "files": digests,
            "skills": skills,
        }
        state_path.write_text(json.dumps(state, indent=1) + "\n")
        with (root / "checks.ndjson").open("a") as handle:
            handle.write(json.dumps({"at": now, "status": status_line, "tag": tag, "pinned": pinned, "changes": len(changes)}) + "\n")
        if changed:
            with (root / "CHANGELOG.md").open("a") as handle:
                handle.write(f"\n## {now} — {status_line} ({tag}, pinned {pinned})\n")
                for change in changes:
                    handle.write(f"- {change}\n")
                for path in diff_paths:
                    handle.write(f"- diff: {path}\n")
        print(f"Status {status_line} (latest {tag}, pinned {pinned}, {len(changes)} changes)")
        return 0
    except Exception as exc:
        report = [
            "# Hardwire upstream watch",
            "",
            f"- Checked: {now}",
            "- Status: FAILED",
            f"- Pinned (opencode-hardwire): {pinned}",
            f"- Error: {exc}",
            "",
        ]
        (root / "latest-report.md").write_text("\n".join(report))
        with (root / "checks.ndjson").open("a") as handle:
            handle.write(json.dumps({"at": now, "status": "FAILED", "pinned": pinned, "error": str(exc)}) + "\n")
        print(f"Status FAILED: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
