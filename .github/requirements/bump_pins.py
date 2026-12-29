"""Move the exact pins in the hand-edited Python CI inputs to their newest aged release.

pip-compile --upgrade never loosens an == pin, so without this step pip, pip-tools and
the build, coverage, Qodana and Windows-only tools stay at whatever release was first pinned. The
python-ci.ps1 Upgrade action runs it in the Linux compiler container before it
regenerates the locks. Django, Gunicorn and Ruff follow compose/.env and are not here.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from collections.abc import Callable, Iterable
from pathlib import Path

INPUTS = ("pip.in", "lock-compiler.in", "build.in", "coverage.in", "qodana.in", "windows.in")

# A pin at the start of a line, with the hash continuation lines that follow it (pip.in keeps
# its own wheel hash because the bootstrap installs from it before pip.txt can be trusted).
_PIN = re.compile(
    r"^(?P<name>[A-Za-z0-9][A-Za-z0-9_.-]*)(?P<extras>\[[A-Za-z0-9_,.-]+\])?==(?P<version>[0-9][A-Za-z0-9.!+_-]*)"
    r"(?P<hashes>(?:[ \t]*\\\r?\n[ \t]*--hash=sha256:[0-9a-f]{64})*)",
    re.MULTILINE,
)
_VERSION = re.compile(r"[0-9][A-Za-z0-9.!+_-]*")
_SHA256 = re.compile(r"[0-9a-f]{64}")

Release = tuple[str, str]  # (version, wheel sha256)
Resolver = Callable[[list[str], int], dict[str, Release]]


def normalize(name: str) -> str:
    return re.sub(r"[-_.]+", "-", name).lower()


def read_pins(content: str) -> dict[str, str]:
    """Return the exact top-level pins of an input file, by normalized name."""
    return {normalize(match["name"]): match["version"] for match in _PIN.finditer(content)}


def parse_report(report: str) -> dict[str, Release]:
    """Read the version and wheel hash pip selected for each package of a --report document."""
    result: dict[str, Release] = {}
    for item in json.loads(report)["install"]:
        name = normalize(item["metadata"]["name"])
        version = item["metadata"]["version"]
        digest = item["download_info"]["archive_info"]["hashes"]["sha256"]
        if not _VERSION.fullmatch(version) or not _SHA256.fullmatch(digest):
            raise ValueError(f"Unexpected version or hash for {name}: {version} {digest}")
        result[name] = (version, digest)
    return result


def resolve_with_pip(names: list[str], min_age_days: int) -> dict[str, Release]:
    """Ask pip for the newest wheel of each package uploaded at least min_age_days ago."""
    command = [sys.executable, "-m", "pip", "install", "--dry-run", "--quiet", "--ignore-installed"]
    command += ["--no-deps", "--only-binary", ":all:", "--report", "-"]
    # The age travels as pip's own PIP_UPLOADED_PRIOR_TO setting, so the argv holds only fixed
    # options and the regex-checked pins of the repository's own input files. 0 clears it.
    env = {key: value for key, value in os.environ.items() if key != "PIP_UPLOADED_PRIOR_TO"}
    if min_age_days:
        env["PIP_UPLOADED_PRIOR_TO"] = f"P{min_age_days}D"
    completed = subprocess.run(  # noqa: S603
        [*command, *names], check=True, stdout=subprocess.PIPE, text=True, timeout=300, env=env
    )
    return parse_report(completed.stdout)


def apply_releases(
    content: str, releases: dict[str, Release], is_newer: Callable[[str, str], bool]
) -> tuple[str, list[str]]:
    """Rewrite each pin that has a newer release; never move a pin backwards."""
    changes: list[str] = []

    def replace(match: re.Match[str]) -> str:
        name = normalize(match["name"])
        current = match["version"]
        if name not in releases or not is_newer(releases[name][0], current):
            return match[0]
        version, digest = releases[name]
        changes.append(f"{match['name']} {current} -> {version}")
        hashes = f" \\\n    --hash=sha256:{digest}" if match["hashes"] else ""
        return f"{match['name']}{match['extras'] or ''}=={version}{hashes}"

    return _PIN.sub(replace, content), changes


def bump(
    directory: Path, min_age_days: int, resolver: Resolver, is_newer: Callable[[str, str], bool]
) -> list[str]:
    """Update the inputs in place and return one line per moved pin."""
    contents = {name: (directory / name).read_bytes().decode("utf-8") for name in INPUTS}
    names = sorted({pin for content in contents.values() for pin in read_pins(content)})
    releases = resolver(names, min_age_days)
    report: list[str] = []
    for name, content in contents.items():
        updated, changes = apply_releases(content, releases, is_newer)
        if updated != content:
            (directory / name).write_bytes(updated.encode("utf-8"))
        report += [f"{name}: {change}" for change in changes]
    return report


def _packaging_is_newer(candidate: str, current: str) -> bool:
    # packaging comes from the hash-verified compiler lock installed before this runs.
    from packaging.version import Version

    return Version(candidate) > Version(current)


def main(argv: Iterable[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--min-age-days", type=int, default=2, help="skip releases newer than this (0 disables)"
    )
    args = parser.parse_args(argv)
    if args.min_age_days < 0:
        parser.error("--min-age-days must not be negative")
    changes = bump(
        Path(__file__).resolve().parent, args.min_age_days, resolve_with_pip, _packaging_is_newer
    )
    print("\n".join(changes) if changes else "All exact pins are at their newest aged release.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
