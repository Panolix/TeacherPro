#!/usr/bin/env python3
"""Generate THIRD_PARTY_NOTICES.txt for TeacherPro.

Collects third-party components shipped in TeacherPro's binaries and bundled
resources:

- Rust crates from ``src-tauri/Cargo.lock`` (via ``cargo metadata --locked``)
- production npm packages from ``package-lock.json`` / ``node_modules``

Each component is listed with its license metadata; license texts shipped in
the package source are collected once (deduplicated by content).

Regenerate after dependency updates:

    python3 scripts/generate_third_party_notices.py
"""
from __future__ import annotations

import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "THIRD_PARTY_NOTICES.txt"
SPDX_DIR = ROOT / "scripts" / "spdx"

# Canonical license texts used when a package does not carry a license file
# itself (its SPDX expression is recorded in Cargo metadata instead).
SPDX_FILES = {
    "mit": "MIT.txt",
    "apache-2.0": "Apache-2.0.txt",
    "bsd-3-clause": "BSD-3-Clause.txt",
    "bsl-1.0": "BSL-1.0.txt",
    "mpl-2.0": "MPL-2.0.txt",
    "zlib": "Zlib.txt",
    "isc": "ISC.txt",
}

LICENSE_NAME_RE = re.compile(
    r"^(licen[cs]e|copying|notice|unlicense|patents|authors|copyright|third.?party)",
    re.IGNORECASE,
)
SELF_NAMES = {"teacherpro"}


def find_license_files(directory: Path) -> list[Path]:
    found: list[Path] = []
    if not directory.is_dir():
        return found
    try:
        entries = sorted(directory.iterdir(), key=lambda p: p.name.lower())
    except OSError:
        return found
    for path in entries:
        if path.is_file() and LICENSE_NAME_RE.match(path.name):
            found.append(path)
    return found


class Texts:
    def __init__(self) -> None:
        self._ids: dict[str, str] = {}
        self._bodies: dict[str, str] = {}
        self.order: list[str] = []

    def add(self, text: str) -> str:
        normalized = text.replace("\r\n", "\n").replace("\r", "\n").strip("\n")
        digest = hashlib.sha256(normalized.encode("utf-8", "replace")).hexdigest()
        if digest in self._ids:
            return self._ids[digest]
        ident = f"L{len(self._ids) + 1}"
        self._ids[digest] = ident
        self._bodies[ident] = normalized
        self.order.append(ident)
        return ident

    def body(self, ident: str) -> str:
        return self._bodies[ident]


def normalize_license(value) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, list):
        parts = [normalize_license(item) for item in value]
        return " OR ".join(p for p in parts if p)
    if isinstance(value, dict):
        return normalize_license(value.get("type") or value.get("name") or "")
    return str(value)


def read_text(path: Path) -> str:
    data = path.read_bytes()
    for encoding in ("utf-8", "utf-8-sig", "latin-1"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", "replace")


def spdx_fallback_ids(expression: str) -> list[str]:
    """Return SPDX ids (as canonical texts) for a simple SPDX expression."""
    ids: list[str] = []
    for token in re.split(r"\s+(?:OR|AND)\s+|\s*/\s*", expression or "", flags=re.IGNORECASE):
        key = token.strip().strip("()").lower()
        if not key or key.startswith(("with ", "license")):
            continue
        filename = SPDX_FILES.get(key)
        if filename and (SPDX_DIR / filename).is_file():
            ids.append(filename)
    return ids


def collect_rust() -> list[dict]:
    manifest = ROOT / "src-tauri" / "Cargo.toml"
    meta = subprocess.run(
        ["cargo", "metadata", "--locked", "--format-version", "1", "--manifest-path", str(manifest)],
        check=True,
        capture_output=True,
        text=True,
    )
    data = json.loads(meta.stdout)
    workspace_members = set(data.get("workspace_members", []))
    items = []
    for pkg in data["packages"]:
        if pkg.get("id") in workspace_members or pkg["name"].lower() in SELF_NAMES:
            continue
        manifest_path = Path(pkg["manifest_path"])
        directory = manifest_path.parent
        license_files = find_license_files(directory)
        if not license_files and pkg.get("license_file"):
            candidate = directory / pkg["license_file"]
            if candidate.is_file():
                license_files.append(candidate)
        items.append(
            {
                "kind": "cargo",
                "name": pkg["name"],
                "version": pkg["version"],
                "license": normalize_license(pkg.get("license")),
                "repo": pkg.get("repository") or "",
                "authors": pkg.get("authors") or [],
                "files": license_files,
            }
        )
    items.sort(key=lambda item: (item["name"].lower(), item["version"]))
    return items


def collect_npm() -> list[dict]:
    lock_path = ROOT / "package-lock.json"
    if not lock_path.is_file():
        return []
    lock = json.loads(lock_path.read_text(encoding="utf-8"))
    packages = lock.get("packages") or {}
    items = []
    for rel, entry in sorted(packages.items()):
        if not rel.startswith("node_modules/"):
            continue
        if entry.get("dev") is True or entry.get("devOptional") is True:
            continue
        # Derive the package name from the path (handles nested node_modules).
        parts = rel.split("node_modules/")
        name = parts[-1].rstrip("/")
        if not name:
            continue
        version = entry.get("version") or ""
        package_dir = ROOT / rel
        info = {}
        pkg_json = package_dir / "package.json"
        license_value = entry.get("license")
        repo = ""
        if pkg_json.is_file():
            try:
                info = json.loads(pkg_json.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                info = {}
            license_value = normalize_license(info.get("license") or info.get("licenses")) or license_value
            repo_field = info.get("repository")
            if isinstance(repo_field, dict):
                repo = repo_field.get("url") or ""
            elif isinstance(repo_field, str):
                repo = repo_field
            if not repo:
                repo = info.get("homepage") or ""
        if name.lower() in SELF_NAMES:
            continue
        items.append(
            {
                "kind": "npm",
                "name": name,
                "version": version,
                "license": normalize_license(license_value),
                "repo": repo,
                "authors": [],
                "files": find_license_files(package_dir),
            }
        )
    # De-duplicate exact name@version entries (nested copies resolve to one notice).
    dedup: dict[tuple[str, str], dict] = {}
    for item in items:
        dedup.setdefault((item["name"], item["version"]), item)
    return sorted(dedup.values(), key=lambda item: (item["name"].lower(), item["version"]))


def main() -> int:
    texts = Texts()
    sections: list[tuple[str, list[dict]]] = [
        ("RUST CRATES", collect_rust()),
        ("NPM PACKAGES (production dependencies)", collect_npm()),
    ]

    lines: list[str] = []
    lines.append("TEACHERPRO - THIRD-PARTY SOFTWARE NOTICES")
    lines.append("=" * 72)
    lines.append("")
    lines.append("TeacherPro's own source code is licensed under CC BY-NC-SA 4.0 (see LICENSE and")
    lines.append("NOTICE). Third-party Rust crates and npm packages bundled with TeacherPro remain")
    lines.append("under their own licenses and notices, reproduced below. Generated by")
    lines.append("scripts/generate_third_party_notices.py from Cargo.lock / package-lock.json;")
    lines.append("regenerate after dependency updates instead of editing this file by hand.")
    lines.append("")

    component_blocks: list[tuple[str, list[str]]] = []
    for heading, items in sections:
        lines.append(heading)
        lines.append("-" * len(heading))
        for item in items:
            label = f"{item['name']} {item['version']}".strip()
            lic = item["license"] or "see license files"
            text_ids = []
            for path in item["files"]:
                try:
                    content = read_text(path)
                except OSError:
                    continue
                if not content.strip():
                    continue
                text_ids.append(texts.add(content))
            unique_ids = list(dict.fromkeys(text_ids))
            if not unique_ids and item["license"]:
                for filename in spdx_fallback_ids(item["license"]):
                    content = read_text(SPDX_DIR / filename)
                    if content.strip():
                        unique_ids.append(texts.add(content))
                unique_ids = list(dict.fromkeys(unique_ids))
            lines.append(f"{label} | {lic}" + (f" | {item['repo']}" if item["repo"] else ""))
            for ident in unique_ids:
                lines.append(f"    license text: [{ident}]")
            if item.get("authors"):
                lines.append("    authors: " + "; ".join(item["authors"]))
        lines.append("")
        component_blocks.append((heading, [line for line in lines]))

    lines.append("LICENSE TEXTS")
    lines.append("=" * 72)
    lines.append("")
    for ident in texts.order:
        lines.append(f"[{ident}]")
        lines.append(texts.body(ident))
        lines.append("")
        lines.append("-" * 72)
        lines.append("")

    OUT.write_text("\n".join(lines).rstrip() + "\n", encoding="utf-8")
    rust_count = len(sections[0][1])
    npm_count = len(sections[1][1])
    print(f"wrote {OUT} ({OUT.stat().st_size} bytes)")
    print(f"rust crates: {rust_count}, npm packages: {npm_count}, unique license texts: {len(texts.order)}")
    missing = [
        f"{item['name']} {item['version']} ({item['license'] or 'no license field'})"
        for _, items in sections
        for item in items
        if not item["files"] and not spdx_fallback_ids(item["license"])
    ]
    print(f"components with no license text at all: {len(missing)}")
    for name in missing[:40]:
        print("  -", name)
    fallback = sum(
        1
        for _, items in sections
        for item in items
        if not item["files"] and spdx_fallback_ids(item["license"])
    )
    print(f"components using canonical SPDX license text: {fallback}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
