from __future__ import annotations

import contextlib
import io
import json
import subprocess
import tempfile
from pathlib import Path
from unittest import TestCase, mock

import bump_pins
from bump_pins import INPUTS, apply_releases, bump, parse_report, read_pins, resolve_with_pip

_OLD = "a" * 64
_OLD_SDIST = "b" * 64
_NEW = "c" * 64


def _numeric_newer(candidate: str, current: str) -> bool:
    return tuple(map(int, candidate.split("."))) > tuple(map(int, current.split(".")))


class BumpPinsTests(TestCase):
    def test_reads_top_level_pins_and_ignores_comments(self) -> None:
        content = "# pip==1.0 is not a pin\nPip_Tools==7.6.2\ncoverage[toml]==7.17.0\n"
        self.assertEqual(read_pins(content), {"pip-tools": "7.6.2", "coverage": "7.17.0"})

    def test_moves_plain_pins_and_keeps_extras_and_comments(self) -> None:
        content = "# Comment stays.\ncoverage[toml]==7.17.0\nwheel==0.48.0\n"
        updated, changes = apply_releases(content, {"coverage": ("7.18.0", _NEW)}, _numeric_newer)
        self.assertEqual(updated, "# Comment stays.\ncoverage[toml]==7.18.0\nwheel==0.48.0\n")
        self.assertEqual(changes, ["coverage 7.17.0 -> 7.18.0"])

    def test_replaces_every_hash_of_a_hashed_pin_with_the_new_wheel_hash(self) -> None:
        content = (
            f"# Pin.\npip==26.3 \\\n    --hash=sha256:{_OLD} \\\n    --hash=sha256:{_OLD_SDIST}\n"
        )
        updated, _ = apply_releases(content, {"pip": ("26.3.1", _NEW)}, _numeric_newer)
        self.assertEqual(updated, f"# Pin.\npip==26.3.1 \\\n    --hash=sha256:{_NEW}\n")

    def test_never_moves_a_pin_backwards_or_rewrites_an_unchanged_one(self) -> None:
        content = f"pip==26.3 \\\n    --hash=sha256:{_OLD}\nwheel==0.48.0\n"
        for version in ("26.2.2", "26.3"):
            updated, changes = apply_releases(content, {"pip": (version, _NEW)}, _numeric_newer)
            self.assertEqual((updated, changes), (content, []), version)

    def test_parses_pip_report_and_rejects_unexpected_values(self) -> None:
        def report(version: str, digest: str) -> str:
            item = {
                "metadata": {"name": "Pip_Tools", "version": version},
                "download_info": {"archive_info": {"hashes": {"sha256": digest}}},
            }
            return json.dumps({"install": [item]})

        self.assertEqual(parse_report(report("7.7.0", _NEW)), {"pip-tools": ("7.7.0", _NEW)})
        for version, digest in (
            ("7.7.0 --index-url x", _NEW),
            ("7.7.0", "C" * 64),
            ("7.7.0", _NEW[:-1]),
        ):
            with self.assertRaises(ValueError):
                parse_report(report(version, digest))

    def test_bump_updates_files_in_place_and_asks_once_for_all_pins(self) -> None:
        calls: list[tuple[list[str], int]] = []

        def resolver(names: list[str], min_age_days: int) -> dict[str, tuple[str, str]]:
            calls.append((names, min_age_days))
            return {
                "pip": ("26.3.1", _NEW),
                "pip-tools": ("7.7.0", _NEW),
                "colorama": ("0.4.6", _NEW),
            }

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in INPUTS:
                (root / name).write_bytes(b"# empty\n")
            (root / "pip.in").write_bytes(f"pip==26.3 \\\n    --hash=sha256:{_OLD}\n".encode())
            (root / "lock-compiler.in").write_bytes(b"pip-tools==7.6.2\n")
            (root / "build.in").write_bytes(b"wheel==0.48.0\n")
            (root / "windows.in").write_bytes(
                f"colorama==0.4.5 \\\n    --hash=sha256:{_OLD}\n".encode()
            )

            report = bump(root, 2, resolver, _numeric_newer)

            self.assertEqual(calls, [(["colorama", "pip", "pip-tools", "wheel"], 2)])
            self.assertEqual(
                report,
                [
                    "pip.in: pip 26.3 -> 26.3.1",
                    "lock-compiler.in: pip-tools 7.6.2 -> 7.7.0",
                    "windows.in: colorama 0.4.5 -> 0.4.6",
                ],
            )
            self.assertEqual((root / "lock-compiler.in").read_bytes(), b"pip-tools==7.7.0\n")
            self.assertEqual((root / "build.in").read_bytes(), b"wheel==0.48.0\n")
            self.assertIn(f"--hash=sha256:{_NEW}", (root / "windows.in").read_text("utf-8"))

    def test_pip_gets_a_fixed_argv_and_the_age_only_through_its_environment(self) -> None:
        item = {
            "metadata": {"name": "pip", "version": "26.3.1"},
            "download_info": {"archive_info": {"hashes": {"sha256": _NEW}}},
        }
        completed = mock.Mock(stdout=json.dumps({"install": [item]}))
        inherited = {"PATH": "x", "PIP_UPLOADED_PRIOR_TO": "P99D"}
        fixed = "-m pip install --dry-run --quiet --ignore-installed --no-deps"
        fixed += " --only-binary :all: --report - pip"
        for days, expected in ((2, "P2D"), (0, None)):
            with (
                mock.patch.dict("bump_pins.os.environ", inherited, clear=True),
                mock.patch("bump_pins.subprocess.run", return_value=completed) as run,
            ):
                self.assertEqual(resolve_with_pip(["pip"], days), {"pip": ("26.3.1", _NEW)})
            argv = run.call_args.args[0]
            self.assertEqual(argv[1:], fixed.split(), days)
            env = run.call_args.kwargs["env"]
            # Only stdout carries the report; pip's errors must reach the terminal.
            self.assertEqual(run.call_args.kwargs["stdout"], subprocess.PIPE, days)
            self.assertFalse({"stderr", "capture_output"} & run.call_args.kwargs.keys(), days)
            self.assertEqual((env["PATH"], env.get("PIP_UPLOADED_PRIOR_TO")), ("x", expected), days)

    def test_main_rejects_a_negative_age_before_any_lookup(self) -> None:
        with (
            mock.patch("bump_pins.bump") as run_bump,
            contextlib.redirect_stderr(io.StringIO()),
            self.assertRaises(SystemExit) as raised,
        ):
            bump_pins.main(["--min-age-days", "-1"])
        self.assertEqual(raised.exception.code, 2)
        run_bump.assert_not_called()

    def test_main_bumps_the_script_directory_and_reports_the_moves(self) -> None:
        for changes, expected in (
            (["pip.in: pip 26.3 -> 26.3.1"], "pip.in: pip 26.3 -> 26.3.1\n"),
            ([], "All exact pins are at their newest aged release.\n"),
        ):
            output = io.StringIO()
            with (
                mock.patch("bump_pins.bump", return_value=changes) as run_bump,
                contextlib.redirect_stdout(output),
            ):
                self.assertEqual(bump_pins.main(["--min-age-days", "7"]), 0)
            directory, days, resolver, _ = run_bump.call_args.args
            self.assertEqual(
                (directory, days, resolver),
                (Path(bump_pins.__file__).resolve().parent, 7, resolve_with_pip),
            )
            self.assertEqual(output.getvalue(), expected)
