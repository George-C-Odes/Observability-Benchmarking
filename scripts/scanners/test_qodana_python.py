"""Tests for Django Qodana isolation, hardening, and inspection coverage."""

import importlib.util
import io
import json
import queue
import subprocess
import sys
import tempfile
import time
import unittest
import xml.etree.ElementTree as ElementTree
from pathlib import Path
from unittest.mock import MagicMock, patch


def load_module(filename: str):
    path = Path(__file__).with_name(filename)
    spec = importlib.util.spec_from_file_location(path.stem.replace("-", "_"), path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Cannot load {path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


runner = load_module("run-qodana-python.py")
report = load_module("qodana-python-report.py")
IMAGE = "jetbrains/qodana-python-community:2026.2@sha256:" + "a" * 64


def sarif_fixture(enabled=True, successful=True):
    ids = sorted(report.REQUIRED_INSPECTIONS)
    ids.extend(f"FixtureInspection{i}" for i in range(report.MIN_ENABLED_INSPECTIONS - len(ids)))
    rules = [{"id": rule_id, "defaultConfiguration": {"enabled": enabled}} for rule_id in ids]
    return {
        "runs": [
            {
                "tool": {"driver": {"rules": []}, "extensions": [{"rules": rules}]},
                "invocations": [{"executionSuccessful": successful}],
                "results": [],
            }
        ]
    }


class InspectionSummaryTests(unittest.TestCase):
    def test_zero_findings_does_not_mean_zero_inspections(self):
        summary = report.inspection_summary(sarif_fixture())
        self.assertEqual(112, summary["enabled"])
        self.assertEqual(0, summary["problems"])
        self.assertTrue(report.coverage_passes(summary))

    def test_disabled_required_inspections_fail(self):
        summary = report.inspection_summary(sarif_fixture(enabled=False))
        self.assertFalse(report.coverage_passes(summary))
        self.assertEqual(sorted(report.REQUIRED_INSPECTIONS), summary["missing_required"])

    def test_count_regression_fails_with_required_inspections_still_enabled(self):
        fixture = sarif_fixture()
        fixture["runs"][0]["tool"]["extensions"][0]["rules"].pop()
        summary = report.inspection_summary(fixture)
        self.assertFalse(summary["missing_required"])
        self.assertFalse(report.coverage_passes(summary))

    def test_unsuccessful_execution_fails(self):
        summary = report.inspection_summary(sarif_fixture(successful=False))
        self.assertFalse(report.coverage_passes(summary))

    def test_one_successful_run_cannot_mask_a_failed_run(self):
        fixture = sarif_fixture()
        fixture["runs"].extend(sarif_fixture(successful=False)["runs"])
        self.assertFalse(report.coverage_passes(report.inspection_summary(fixture)))

    def test_every_invocation_must_explicitly_succeed(self):
        for unsuccessful in ({}, {"executionSuccessful": False}, {"executionSuccessful": None}):
            for failed_first in (False, True):
                with self.subTest(unsuccessful=unsuccessful, failed_first=failed_first):
                    fixture = sarif_fixture()
                    invocations = [{"executionSuccessful": True}, unsuccessful]
                    fixture["runs"][0]["invocations"] = (
                        list(reversed(invocations)) if failed_first else invocations
                    )
                    summary = report.inspection_summary(fixture)
                    self.assertFalse(summary["execution_successful"])
                    self.assertFalse(report.coverage_passes(summary))

    def test_truthy_non_boolean_success_flags_fail(self):
        for value in (1, "true", "false", [True], {"success": True}):
            with self.subTest(value=value):
                fixture = sarif_fixture(successful=value)
                fixture["runs"][0]["invocations"].append({"executionSuccessful": True})
                self.assertFalse(report.coverage_passes(report.inspection_summary(fixture)))

    def test_every_run_requires_nonempty_invocations(self):
        for missing_key in (False, True):
            with self.subTest(missing_key=missing_key):
                fixture = sarif_fixture()
                other_run = sarif_fixture()["runs"][0]
                if missing_key:
                    other_run.pop("invocations")
                else:
                    other_run["invocations"] = []
                fixture["runs"].append(other_run)
                self.assertFalse(report.coverage_passes(report.inspection_summary(fixture)))

    def test_multiple_successful_invocations_and_runs_pass(self):
        fixture = sarif_fixture()
        fixture["runs"].extend(sarif_fixture()["runs"])
        for run in fixture["runs"]:
            run["invocations"].append({"executionSuccessful": True})
        self.assertTrue(report.coverage_passes(report.inspection_summary(fixture)))

    def test_duplicate_rule_ids_do_not_inflate_coverage(self):
        fixture = sarif_fixture()
        rules = fixture["runs"][0]["tool"]["extensions"][0]["rules"]
        fixture["runs"][0]["tool"]["driver"]["rules"] = rules
        self.assertEqual(112, report.inspection_summary(fixture)["enabled"])

    def test_missing_and_malformed_sarif_still_produce_diagnostics(self):
        with (
            tempfile.TemporaryDirectory() as temporary,
            patch.dict(report.os.environ, {"RUNNER_TEMP": temporary}),
        ):
            results = Path(temporary) / "qodana-python/results"
            results.mkdir(parents=True)
            for contents in (None, "not json", "null", "[]"):
                with self.subTest(contents=contents):
                    if contents is not None:
                        (results / "qodana.sarif.json").write_text(contents, encoding="utf-8")
                    self.assertEqual(1, report.summarize_results(results))
                    summary = json.loads((results / "inspection-summary.json").read_text("utf-8"))
                    self.assertIn("error", summary)
                    self.assertIn("FAIL", (results / "inspection-summary.md").read_text("utf-8"))


class ReportPathTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        environment = patch.dict(report.os.environ, {"RUNNER_TEMP": str(self.root)})
        environment.start()
        self.addCleanup(environment.stop)
        self.results = self.root / "qodana-python/results"

    def create_symlink(self, link: Path, target: Path, *, directory=False):
        try:
            link.symlink_to(target, target_is_directory=directory)
        except (OSError, NotImplementedError) as error:
            self.skipTest(f"Symlinks are unavailable: {error}")

    def test_valid_results_produce_passing_summary(self):
        self.results.mkdir(parents=True)
        (self.results / "qodana.sarif.json").write_text(
            json.dumps(sarif_fixture()), encoding="utf-8"
        )
        self.assertEqual(0, report.summarize_results(self.results))
        summary = json.loads((self.results / "inspection-summary.json").read_text("utf-8"))
        self.assertTrue(report.coverage_passes(summary))
        self.assertIn("PASS", (self.results / "inspection-summary.md").read_text("utf-8"))

    def test_missing_results_directory_still_produces_diagnostics(self):
        self.assertEqual(1, report.summarize_results(self.results))
        self.assertTrue((self.results / "inspection-summary.json").is_file())
        self.assertIn("FAIL", (self.results / "inspection-summary.md").read_text("utf-8"))

    def test_cli_rejects_mixed_invocations_and_retains_diagnostics(self):
        self.results.mkdir(parents=True)
        for failure in ({"executionSuccessful": False}, {}):
            with self.subTest(failure=failure):
                fixture = sarif_fixture()
                fixture["runs"][0]["invocations"].append(failure)
                (self.results / "qodana.sarif.json").write_text(
                    json.dumps(fixture), encoding="utf-8"
                )
                # Fixed current Python and repository-owned script; no shell/user command.
                completed = subprocess.run(  # noqa: S603
                    [
                        sys.executable,
                        str(Path(__file__).with_name("qodana-python-report.py")),
                        str(self.results),
                    ],
                    env=dict(report.os.environ),
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    timeout=10,
                    check=False,
                )
                self.assertEqual(1, completed.returncode, completed.stderr)
                self.assertIn("FAIL", completed.stdout)
                summary = json.loads((self.results / "inspection-summary.json").read_text("utf-8"))
                self.assertFalse(summary["execution_successful"])
                self.assertEqual(report.MIN_ENABLED_INSPECTIONS, summary["enabled"])
                self.assertFalse(summary["missing_required"])
                markdown = (self.results / "inspection-summary.md").read_text("utf-8")
                self.assertIn("FAIL", markdown)
                self.assertIn("Analysis did not report a successful execution.", markdown)

    def test_arbitrary_paths_are_rejected_before_filesystem_changes(self):
        for path in (
            self.root / "outside",
            self.results / "../../outside",
            self.root / "qodana-python/results-other",
            self.results / "child",
            self.root,
        ):
            with self.subTest(path=path), self.assertRaisesRegex(ValueError, "Results directory"):
                report.summarize_results(path)
            self.assertEqual([], list(self.root.iterdir()))

    def test_os_temporary_directory_is_used_locally(self):
        with (
            patch.dict(report.os.environ, {}, clear=True),
            patch.object(report.tempfile, "gettempdir", return_value=str(self.root)),
        ):
            self.assertEqual(1, report.summarize_results(self.results))
        self.assertTrue((self.results / "inspection-summary.json").is_file())

    def test_symlinked_results_directory_is_rejected(self):
        outside = self.root / "outside"
        outside.mkdir()
        self.results.parent.mkdir()
        self.create_symlink(self.results, outside, directory=True)
        with self.assertRaisesRegex(ValueError, "Results directory"):
            report.summarize_results(self.results)
        self.assertEqual([], list(outside.iterdir()))

    def test_symlinked_parent_directory_is_rejected_before_mkdir(self):
        outside = self.root / "outside"
        outside.mkdir()
        self.create_symlink(self.results.parent, outside, directory=True)
        with self.assertRaisesRegex(ValueError, "Results directory"):
            report.summarize_results(self.results)
        self.assertEqual([], list(outside.iterdir()))

    def test_symlinked_report_files_are_rejected_before_reading_or_writing(self):
        self.results.mkdir(parents=True)
        for filename in ("qodana.sarif.json", "inspection-summary.json", "inspection-summary.md"):
            outside = self.root / "outside"
            outside.write_text("unchanged", encoding="utf-8")
            link = self.results / filename
            self.create_symlink(link, outside)
            with (
                self.subTest(filename=filename),
                patch.object(report.Path, "read_text") as read,
                patch.object(report.Path, "write_text") as write,
                self.assertRaisesRegex(ValueError, "Symlinked report files"),
            ):
                report.summarize_results(self.results)
            read.assert_not_called()
            write.assert_not_called()
            self.assertEqual("unchanged", outside.read_text("utf-8"))
            self.assertEqual([filename], [path.name for path in self.results.iterdir()])
            link.unlink()

    def test_dangling_report_symlink_is_rejected(self):
        self.results.mkdir(parents=True)
        outside = self.root / "missing"
        self.create_symlink(self.results / "inspection-summary.json", outside)
        with self.assertRaisesRegex(ValueError, "Symlinked report files"):
            report.summarize_results(self.results)
        self.assertFalse(outside.exists())
        self.assertFalse((self.results / "inspection-summary.md").exists())


class ScanRunnerTests(unittest.TestCase):
    def test_git_commands_are_bounded_and_timeouts_fail(self):
        with (
            patch.object(runner, "executable", return_value="git"),
            patch.object(
                runner.subprocess, "check_output", return_value="/repository/.git\n"
            ) as check_output,
        ):
            self.assertEqual(
                "/repository/.git", runner.git_output(Path("/repository"), "rev-parse")
            )
            self.assertEqual(runner.GIT_TIMEOUT_SECONDS, check_output.call_args.kwargs["timeout"])
            check_output.side_effect = subprocess.TimeoutExpired("git", runner.GIT_TIMEOUT_SECONDS)
            with self.assertRaisesRegex(RuntimeError, "Git command timed out"):
                runner.git_output(Path("/repository"), "rev-parse")

    def test_command_is_unprivileged_git_isolated_and_django_scoped(self):
        with (
            patch.object(runner, "git_output") as git_output,
            patch.object(runner, "executable", side_effect=lambda name: name),
            patch.object(runner.os, "getuid", return_value=1001, create=True),
            patch.object(runner.os, "getgid", return_value=1001, create=True),
        ):
            command = runner.docker_command(
                Path("/repository"), Path("/stage"), IMAGE, "qodana-test"
            )
        self.assertEqual(["docker", "run", "--init", "--name"], command[:4])
        self.assertIn("--cap-drop=ALL", command)
        self.assertIn("--security-opt=no-new-privileges", command)
        self.assertIn("1001:1001", command)
        git_output.assert_not_called()
        self.assertFalse(any(value.startswith("GIT_") for value in command))
        mounts = [command[i + 1] for i, value in enumerate(command) if value == "--mount"]
        self.assertEqual(3, len(mounts))
        self.assertFalse(any("/.git/" in mount or "/opt/project-git" in mount for mount in mounts))
        self.assertFalse(
            any("target=/data/workspace" in m and "source=/repository," in m for m in mounts)
        )
        self.assertIn("--project-dir=/data/workspace/services/python/django", command)
        self.assertIn("--results-dir=/tmp/qodana-results", command)
        self.assertIn("--report-dir=/tmp/qodana-results/report", command)
        self.assertIn("QODANA_PYTHON_PATH=/opt/miniconda3/bin/python3", command)
        self.assertNotIn("--privileged", command)

    def test_root_host_user_is_rejected(self):
        with (
            patch.object(runner, "git_output", return_value="/repository/.git"),
            patch.object(runner.os, "getuid", return_value=0, create=True),
        ):
            with self.assertRaisesRegex(ValueError, "non-root"):
                runner.docker_command(Path("/repository"), Path("/stage"), IMAGE, "qodana-test")

    def test_staging_omits_host_metadata_secrets_and_build_outputs(self):
        with tempfile.TemporaryDirectory() as temporary:
            workspace = Path(temporary) / "repository"
            source = workspace / "services/python/django"
            source.mkdir(parents=True)
            (source / "app.py").write_text("pass\n", encoding="utf-8")
            (source / ".env").write_text("secret", encoding="utf-8")
            (source / "module.iml").write_text("host SDK", encoding="utf-8")
            for name in (".git", ".idea", ".venv", "__pycache__", "build"):
                (source / name).mkdir()
                (source / name / "ignored").touch()
            (workspace / ".git").mkdir()
            (workspace / ".git/config").write_text(
                "[http]\nextraHeader = Authorization: SYNTHETIC-SECRET\n", encoding="utf-8"
            )
            (workspace / "unrelated-secret").touch()
            staging = Path(temporary) / "stage"
            runner.stage_project(workspace, staging)
            destination = staging / "workspace/services/python/django"
            self.assertEqual(["app.py"], sorted(path.name for path in destination.iterdir()))
            self.assertFalse((staging / "workspace/unrelated-secret").exists())
            self.assertTrue((source / ".env").exists())
            self.assertFalse((staging / "workspace/.git").exists())

    def test_mutable_or_paid_image_is_rejected_before_docker(self):
        with tempfile.TemporaryDirectory() as temporary:
            for image in (
                "jetbrains/qodana-python-community:2026.2",
                "jetbrains/qodana-python:2026.2@sha256:" + "a" * 64,
            ):
                with self.subTest(image=image), self.assertRaisesRegex(ValueError, "Community"):
                    runner.run_scan(Path(temporary), Path(temporary) / "results", image)

    def test_stale_results_are_rejected(self):
        with tempfile.TemporaryDirectory() as temporary:
            results = Path(temporary) / "results"
            results.mkdir()
            (results / "qodana.sarif.json").touch()
            with self.assertRaisesRegex(ValueError, "empty"):
                runner.run_scan(Path(temporary), results, IMAGE)

    def test_scan_exports_results_and_cleans_up_even_when_gate_fails(self):
        statuses = ((0, 0, 0, 0), (255, 0, 0, 255), (0, 1, 0, 1), (0, 0, 1, 1))
        for scan_status, copy_status, cleanup_status, expected in statuses:
            with tempfile.TemporaryDirectory() as temporary:
                process = MagicMock()
                process.stdout = io.StringIO("Analyzer diagnostic\n")
                process.wait.return_value = scan_status
                process.poll.return_value = scan_status
                with (
                    self.subTest(scan_status=scan_status, copy_status=copy_status),
                    patch.object(runner, "stage_project"),
                    patch.object(runner, "git_provenance", return_value={"revisionId": "a" * 40}),
                    patch.object(runner, "add_sarif_provenance", return_value=0) as annotate,
                    patch.object(runner, "docker_command", return_value=["docker", "run"]),
                    patch.object(runner.subprocess, "Popen", return_value=process),
                    patch.object(
                        runner.subprocess, "call", side_effect=[copy_status, cleanup_status]
                    ) as call,
                ):
                    results = Path(temporary) / "results"
                    status = runner.run_scan(Path(temporary), results, IMAGE)
                self.assertEqual(expected, status)
                self.assertEqual(copy_status == 0, annotate.called)
                self.assertEqual("cp", call.call_args_list[0].args[0][1])
                self.assertEqual(["rm", "--force"], call.call_args_list[1].args[0][1:3])
                self.assertEqual(
                    runner.COPY_TIMEOUT_SECONDS, call.call_args_list[0].kwargs["timeout"]
                )
                self.assertEqual(
                    runner.REMOVE_TIMEOUT_SECONDS, call.call_args_list[1].kwargs["timeout"]
                )
                self.assertIn("Analyzer diagnostic", (results / "scan.log").read_text("utf-8"))

    def test_scan_copy_and_removal_timeouts_fail_without_skipping_cleanup(self):
        timeout = subprocess.TimeoutExpired("docker", 1)
        cases = (
            (runner.TIMEOUT_STATUS, [0, 0]),
            (0, [timeout, 0]),
            (0, [0, timeout]),
            (runner.TIMEOUT_STATUS, [timeout, timeout]),
            (0, [OSError("daemon unavailable"), 0]),
        )
        for scan_status, commands in cases:
            with (
                self.subTest(scan_status=scan_status, commands=commands),
                tempfile.TemporaryDirectory() as temporary,
                patch.object(runner, "stage_project"),
                patch.object(runner, "git_provenance", return_value={"revisionId": "a" * 40}),
                patch.object(runner, "add_sarif_provenance", return_value=0),
                patch.object(runner, "docker_command", return_value=["docker", "run"]),
                patch.object(runner, "stream_scan", return_value=scan_status) as scan,
                patch.object(runner.subprocess, "call", side_effect=commands) as call,
            ):
                results = Path(temporary) / "results"
                status = runner.run_scan(Path(temporary), results, IMAGE)
                self.assertNotEqual(0, status)
                self.assertEqual(runner.SCAN_TIMEOUT_SECONDS, scan.call_args.args[2])
                self.assertEqual(["cp", "rm"], [item.args[0][1] for item in call.call_args_list])
                if any(isinstance(item, subprocess.TimeoutExpired) for item in commands):
                    self.assertIn("timed out", (results / "scan.log").read_text("utf-8"))

    def test_scan_exception_still_attempts_bounded_removal(self):
        with (
            tempfile.TemporaryDirectory() as temporary,
            patch.object(runner, "stage_project"),
            patch.object(runner, "git_provenance", return_value={"revisionId": "a" * 40}),
            patch.object(runner, "docker_command", return_value=["docker", "run"]),
            patch.object(runner, "stream_scan", side_effect=OSError("cannot start Docker")),
            patch.object(runner.subprocess, "call", return_value=0) as call,
        ):
            with self.assertRaisesRegex(OSError, "cannot start Docker"):
                runner.run_scan(Path(temporary), Path(temporary) / "results", IMAGE)
            call.assert_called_once()
            self.assertEqual(["rm", "--force"], call.call_args.args[0][1:3])
            self.assertEqual(runner.REMOVE_TIMEOUT_SECONDS, call.call_args.kwargs["timeout"])

    def test_provenance_failure_fails_scan_but_does_not_skip_removal(self):
        with (
            tempfile.TemporaryDirectory() as temporary,
            patch.object(runner, "stage_project"),
            patch.object(runner, "git_provenance", return_value={"revisionId": "a" * 40}),
            patch.object(runner, "add_sarif_provenance", return_value=1),
            patch.object(runner, "docker_command", return_value=["docker", "run"]),
            patch.object(runner, "stream_scan", return_value=0),
            patch.object(runner.subprocess, "call", return_value=0) as call,
        ):
            self.assertEqual(
                1, runner.run_scan(Path(temporary), Path(temporary) / "results", IMAGE)
            )
        self.assertEqual(["cp", "rm"], [item.args[0][1] for item in call.call_args_list])

    def test_export_keeps_shell_metacharacters_in_one_argument(self):
        with (
            tempfile.TemporaryDirectory() as temporary,
            patch.object(runner, "stage_project"),
            patch.object(runner, "git_provenance", return_value={"revisionId": "a" * 40}),
            patch.object(runner, "add_sarif_provenance", return_value=0),
            patch.object(runner, "docker_command", return_value=["docker", "run"]),
            patch.object(runner, "stream_scan", return_value=0),
            patch.object(runner.subprocess, "call", return_value=0) as call,
        ):
            results = Path(temporary) / "results; $(not-a-command)"
            self.assertEqual(0, runner.run_scan(Path(temporary), results, IMAGE))
            self.assertEqual(str(results.resolve()), call.call_args_list[0].args[0][-1])
        for item in call.call_args_list:
            self.assertIsInstance(item.args[0], list)
            self.assertFalse(item.kwargs.get("shell", False))
        self.assertRegex(call.call_args_list[1].args[0][-1], r"^qodana-python-[a-f0-9]{32}$")


class CommandLineTests(unittest.TestCase):
    def test_scans_the_workspace_with_the_image_pinned_in_its_configuration(self):
        with tempfile.TemporaryDirectory() as temporary:
            workspace = Path(temporary).resolve()
            source = workspace / "services/python/django"
            source.mkdir(parents=True)
            (source / "qodana.yaml").write_text(
                f"version: '1.0'\nlinter: {IMAGE}\n", encoding="utf-8"
            )
            results = workspace / "results"
            with patch.object(runner, "run_scan", return_value=255) as scan:
                status = runner.main(["--workspace", str(workspace), "--results-dir", str(results)])
        self.assertEqual(255, status)
        scan.assert_called_once_with(workspace, results, IMAGE)

    def test_results_directory_is_required(self):
        # Fixed current Python and repository-owned script; no shell/user command.
        completed = subprocess.run(  # noqa: S603
            [sys.executable, str(Path(runner.__file__))],
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=30,
            check=False,
        )
        self.assertEqual(2, completed.returncode)
        self.assertIn("--results-dir", completed.stderr)

    def test_missing_executable_is_named(self):
        with (
            patch.object(runner.shutil, "which", return_value=None),
            self.assertRaisesRegex(RuntimeError, "not found: docker"),
        ):
            runner.executable("docker")


class SourceBoundaryTests(unittest.TestCase):
    def test_source_must_be_a_directory(self):
        with tempfile.TemporaryDirectory() as temporary:
            workspace = Path(temporary)
            (workspace / "services/python").mkdir(parents=True)
            (workspace / "services/python/django").touch()
            with self.assertRaisesRegex(ValueError, "must be a directory"):
                runner.django_source(workspace)

    def test_link_that_appears_while_copying_is_rejected(self):
        # A source that changes after its entries were validated, as in a concurrent checkout.
        with tempfile.TemporaryDirectory() as temporary:
            workspace = Path(temporary) / "repository"
            source = workspace / "services/python/django"
            source.mkdir(parents=True)
            (source / "app.py").touch()
            staged = Path(temporary) / "stage/workspace/services/python/django/app.py"
            with (
                patch.object(runner.Path, "is_symlink", autospec=True) as symlink,
                self.assertRaisesRegex(ValueError, "Symlinked source"),
            ):
                symlink.side_effect = staged.__eq__
                runner.stage_project(workspace, Path(temporary) / "stage")

    def test_junction_source_parent_is_rejected_before_copying(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            workspace = root / "repository"
            (workspace / "services/python/django").mkdir(parents=True)
            for relative in ("services", "services/python", "services/python/django"):
                target = workspace / relative
                with (
                    self.subTest(relative=relative),
                    patch.object(runner.Path, "is_junction", autospec=True) as junction,
                    patch.object(runner.shutil, "copytree") as copy,
                ):
                    junction.side_effect = target.__eq__
                    with self.assertRaisesRegex(ValueError, "Symlinked source"):
                        runner.stage_project(workspace, root / "stage")
                    copy.assert_not_called()
                    self.assertFalse((root / "stage").exists())

    def test_redirected_source_root_or_parent_is_rejected_before_copying(self):
        for relative in ("services", "services/python", "services/python/django"):
            with self.subTest(relative=relative), tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary)
                workspace = root / "repository"
                workspace.mkdir()
                outside = root / "outside"
                outside.mkdir()
                (outside / "outside-only.txt").write_text("unchanged", encoding="utf-8")
                link = workspace / relative
                link.parent.mkdir(parents=True, exist_ok=True)
                try:
                    link.symlink_to(outside, target_is_directory=True)
                except (OSError, NotImplementedError) as error:
                    self.skipTest(f"Symlinks unavailable: {error}")
                staging = root / "stage"
                with (
                    patch.object(runner.shutil, "copytree") as copy,
                    self.assertRaisesRegex(ValueError, "Symlinked source"),
                ):
                    runner.stage_project(workspace, staging)
                copy.assert_not_called()
                self.assertFalse(staging.exists())
                self.assertEqual("unchanged", (outside / "outside-only.txt").read_text("utf-8"))

    def test_descendant_symlink_is_still_rejected(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source = root / "repository/services/python/django"
            source.mkdir(parents=True)
            outside = root / "outside"
            outside.write_text("unchanged", encoding="utf-8")
            try:
                (source / "linked.py").symlink_to(outside)
            except (OSError, NotImplementedError) as error:
                self.skipTest(f"Symlinks unavailable: {error}")
            with self.assertRaisesRegex(ValueError, "Symlinked source"):
                runner.stage_project(root / "repository", root / "stage")
            self.assertEqual("unchanged", outside.read_text("utf-8"))


class ProvenanceTests(unittest.TestCase):
    def test_shallow_detached_checkout_retains_revision_and_sanitized_remote(self):
        with tempfile.TemporaryDirectory() as temporary:
            source = Path(temporary) / "source"
            checkout = Path(temporary) / "checkout"
            git = runner.executable("git")

            def command(*arguments):
                return subprocess.check_output(  # noqa: S603
                    [git, *arguments], stderr=subprocess.DEVNULL, text=True, timeout=30
                ).strip()

            command("init", "--initial-branch=main", str(source))
            command("-C", str(source), "config", "user.name", "CI fixture")
            command("-C", str(source), "config", "user.email", "ci@example.invalid")
            for content in ("first", "second"):
                (source / "source.txt").write_text(content, encoding="utf-8")
                command("-C", str(source), "add", "source.txt")
                command("-C", str(source), "commit", "-m", "fixture")
            revision = command("-C", str(source), "rev-parse", "HEAD")
            command("clone", "--no-local", "--depth=1", source.as_uri(), str(checkout))
            command("-C", str(checkout), "checkout", "--detach", "HEAD")
            command(
                "-C",
                str(checkout),
                "remote",
                "set-url",
                "origin",
                "https://fixture:synthetic-token@example.invalid/org/repo?token=secret#fragment",
            )
            self.assertEqual(
                "true", command("-C", str(checkout), "rev-parse", "--is-shallow-repository")
            )
            self.assertEqual("1", command("-C", str(checkout), "rev-list", "--count", "HEAD"))
            self.assertEqual(
                {"revisionId": revision, "repositoryUri": "https://example.invalid/org/repo"},
                runner.git_provenance(checkout),
            )

    def test_remote_uri_drops_credentials_query_and_fragment(self):
        cases = (
            (
                "https://user:token@example.com/org/repo.git?token=secret#private",
                "https://example.com/org/repo.git",
            ),
            (
                "ssh://git:token@example.com:2222/org/repo.git",
                "ssh://example.com:2222/org/repo.git",
            ),
            ("git@example.com:org/repo.git?secret=token#private", "ssh://example.com/org/repo.git"),
            ("https://[::1]:443/org/repo", "https://[::1]:443/org/repo"),
        )
        for remote, expected in cases:
            with self.subTest(remote=remote):
                self.assertEqual(expected, runner.sanitized_repository_uri(remote))

    def test_local_invalid_or_unsupported_remotes_are_omitted(self):
        for remote in (
            "",
            "/home/private/repo",
            "../private",
            "C:/private/repo",
            "file:///home/private",
            "ext::command",
            "https://host:bad/repo",
            "https://[broken",
            "https://host/repo\nsecret",
            "https://host\\private",
            "https://under_score.example/repo",
        ):
            with self.subTest(remote=remote):
                self.assertIsNone(runner.sanitized_repository_uri(remote))

    def test_git_collection_exports_only_sanitized_scalar_metadata(self):
        with patch.object(
            runner,
            "git_output",
            side_effect=[
                "a" * 40,
                "feature/scan",
                "https://user:token@example.com/org/repo?secret=yes",
            ],
        ) as git:
            provenance = runner.git_provenance(Path("/repository"))
        self.assertEqual(
            {
                "revisionId": "a" * 40,
                "branch": "feature/scan",
                "repositoryUri": "https://example.com/org/repo",
            },
            provenance,
        )
        self.assertEqual(3, git.call_count)
        self.assertNotIn("token", json.dumps(provenance))

    def test_detached_checkout_without_remote_retains_revision(self):
        missing = subprocess.CalledProcessError(1, "git")
        with patch.object(runner, "git_output", side_effect=["a" * 40, missing, missing]):
            self.assertEqual({"revisionId": "a" * 40}, runner.git_provenance(Path("/repository")))

    def test_invalid_revision_and_git_failures_do_not_leak_values(self):
        with patch.object(runner, "git_output", return_value="private-value"):
            with self.assertRaisesRegex(ValueError, "invalid revision") as error:
                runner.git_provenance(Path("/repository"))
            self.assertNotIn("private-value", str(error.exception))
        failure = subprocess.CalledProcessError(128, "git")
        for outputs in (["a" * 40, failure], ["a" * 40, "main", failure]):
            with (
                self.subTest(outputs=outputs),
                patch.object(runner, "git_output", side_effect=outputs),
                self.assertRaises(subprocess.CalledProcessError),
            ):
                runner.git_provenance(Path("/repository"))

    def test_empty_branch_and_local_remote_are_omitted(self):
        with patch.object(runner, "git_output", side_effect=["a" * 40, "", "/home/private/repo"]):
            self.assertEqual({"revisionId": "a" * 40}, runner.git_provenance(Path("/repository")))

    def test_sarif_without_a_network_remote_keeps_the_revision_as_a_property(self):
        # SARIF requires a repositoryUri in versionControlProvenance.
        with tempfile.TemporaryDirectory() as temporary:
            results = Path(temporary).resolve()
            fixture = sarif_fixture()
            fixture["runs"][0]["versionControlProvenance"] = [{"repositoryUri": "file:///old"}]
            fixture["runs"][0]["properties"] = {"kept": True}
            path = results / "qodana.sarif.json"
            path.write_text(json.dumps(fixture), encoding="utf-8")
            provenance = {"revisionId": "a" * 40}
            self.assertEqual(0, runner.add_sarif_provenance(results, provenance, io.StringIO()))
            run = json.loads(path.read_text("utf-8"))["runs"][0]
        self.assertNotIn("versionControlProvenance", run)
        self.assertEqual({"kept": True, "gitProvenance": provenance}, run["properties"])

    def test_sarif_enrichment_preserves_findings_and_invocations_in_all_runs(self):
        with tempfile.TemporaryDirectory() as temporary:
            results = Path(temporary).resolve()
            fixture = sarif_fixture()
            fixture["runs"].extend(sarif_fixture(successful=False)["runs"])
            for run in fixture["runs"]:
                run["results"] = [{"ruleId": "example", "message": {"text": "finding"}}]
                run["versionControlProvenance"] = [{"repositoryUri": "file:///old"}]
            path = results / "qodana.sarif.json"
            path.write_text(json.dumps(fixture), encoding="utf-8")
            provenance = {"revisionId": "a" * 40, "repositoryUri": "https://example.com/repo"}
            self.assertEqual(0, runner.add_sarif_provenance(results, provenance, io.StringIO()))
            updated = json.loads(path.read_text("utf-8"))
            for before, after in zip(fixture["runs"], updated["runs"], strict=True):
                self.assertEqual([provenance], after.pop("versionControlProvenance"))
                before.pop("versionControlProvenance")
                self.assertEqual(before, after)

    def test_missing_or_malformed_sarif_fails_without_overwriting_evidence(self):
        with tempfile.TemporaryDirectory() as temporary:
            results = Path(temporary)
            path = results / "qodana.sarif.json"
            for contents in (None, "private-invalid-value", "null", "[]", '{"runs": []}'):
                with self.subTest(contents=contents):
                    if contents is not None:
                        path.write_text(contents, encoding="utf-8")
                    log = io.StringIO()
                    self.assertEqual(1, runner.add_sarif_provenance(results, {}, log))
                    self.assertNotIn("private-invalid-value", log.getvalue())
                    if contents is not None:
                        self.assertEqual(contents, path.read_text("utf-8"))

    def test_symlinked_sarif_is_not_read_or_written(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            results = root / "results"
            results.mkdir()
            outside = root / "outside"
            outside.write_text("unchanged", encoding="utf-8")
            try:
                (results / "qodana.sarif.json").symlink_to(outside)
            except (OSError, NotImplementedError) as error:
                self.skipTest(f"Symlinks unavailable: {error}")
            self.assertEqual(1, runner.add_sarif_provenance(results, {}, io.StringIO()))
            self.assertEqual("unchanged", outside.read_text("utf-8"))


class StreamingDeadlineTests(unittest.TestCase):
    def test_silent_partial_continuous_and_closed_output_cannot_defeat_deadline(self):
        programs = (
            "import time; time.sleep(10)",
            "import sys, time; sys.stdout.write('partial'); sys.stdout.flush(); time.sleep(10)",
            "import time\nwhile True:\n print('diagnostic', flush=True)\n time.sleep(0.01)",
            "import os, time; os.close(1); os.close(2); time.sleep(10)",
        )
        real_popen = subprocess.Popen
        processes = []

        def start_process(*args, **kwargs):
            # Test-only, fixed current Python executable and literal programs above.
            process = real_popen(*args, **kwargs)  # noqa: S603
            processes.append(process)
            return process

        for program in programs:
            processes.clear()
            with (
                self.subTest(program=program),
                patch.object(runner.subprocess, "Popen", side_effect=start_process),
                patch("builtins.print"),
            ):
                log = io.StringIO()
                started = time.monotonic()
                self.assertEqual(
                    runner.TIMEOUT_STATUS,
                    runner.stream_scan([sys.executable, "-u", "-c", program], log, 0.4),
                )
                self.assertLess(time.monotonic() - started, 5)
                self.assertIsNotNone(processes[0].poll())
                self.assertIn("Qodana scan timed out", log.getvalue())

    def test_expired_deadline_fails_even_when_output_is_waiting(self):
        process = MagicMock()
        process.stdout = io.StringIO("diagnostic\n")
        process.poll.return_value = 0
        log = io.StringIO()
        with patch.object(runner.subprocess, "Popen", return_value=process):
            self.assertEqual(runner.TIMEOUT_STATUS, runner.stream_scan(["docker", "run"], log, 0))
        self.assertIn("timed out", log.getvalue())

    def test_reader_failures_are_raised_instead_of_ending_the_scan_as_successful(self):
        broken = MagicMock()
        broken.__iter__.side_effect = OSError("pipe failed")
        for stdout, message in ((None, "pipe was not created"), (broken, "pipe failed")):
            process = MagicMock(stdout=stdout)
            process.poll.return_value = 0
            with (
                self.subTest(message=message),
                patch.object(runner.subprocess, "Popen", return_value=process),
                self.assertRaisesRegex((OSError, RuntimeError), message),
            ):
                runner.stream_scan(["docker", "run"], io.StringIO(), 10)

    def test_reader_always_signals_the_end_of_the_output(self):
        events = queue.Queue()
        runner.read_scan_output(io.StringIO("one\n"), events)
        self.assertEqual(["one\n", None], [events.get_nowait(), events.get_nowait()])

    def test_client_reaping_after_timeout_is_also_bounded(self):
        process = MagicMock()
        process.stdout = io.StringIO("")
        process.poll.return_value = None
        process.wait.side_effect = subprocess.TimeoutExpired("docker", 1)
        log = io.StringIO()
        with patch.object(runner.subprocess, "Popen", return_value=process):
            self.assertEqual(runner.TIMEOUT_STATUS, runner.stream_scan(["docker", "run"], log, 1))
        process.kill.assert_called_once()
        self.assertEqual(
            runner.PROCESS_EXIT_TIMEOUT_SECONDS, process.wait.call_args.kwargs["timeout"]
        )
        self.assertIn("did not exit after being killed", log.getvalue())


class WorkflowContractTests(unittest.TestCase):
    def test_results_directory_is_exported_before_scanning(self):
        root = Path(__file__).resolve().parents[2]
        workflow = (root / ".github/workflows/django_python_quality.yml").read_text("utf-8")
        qodana = workflow.split("\n  qodana:\n", 1)[1]
        self.assertNotIn("\n    env:", qodana)
        export = 'echo "RESULTS_DIR=$RUNNER_TEMP/qodana-python/results" >> "$GITHUB_ENV"'
        self.assertIn(export, qodana)
        self.assertLess(
            qodana.index(export), qodana.index("python scripts/scanners/run-qodana-python.py")
        )
        self.assertIn("${{ runner.temp }}/qodana-python/results/report/", qodana)

    def test_subprocess_deadlines_leave_time_for_ci_setup_and_artifacts(self):
        budget = (
            3 * runner.GIT_TIMEOUT_SECONDS
            + runner.SCAN_TIMEOUT_SECONDS
            + runner.COPY_TIMEOUT_SECONDS
            + runner.REMOVE_TIMEOUT_SECONDS
            + runner.PROCESS_EXIT_TIMEOUT_SECONDS
            + 1
        )
        self.assertLess(budget, 28 * 60)


class CompatibilityProfileTests(unittest.TestCase):
    def test_managed_profile_targets_only_python_313(self):
        root = Path(__file__).resolve().parents[2]
        profile_path = root / "services/python/django/quality/Project_Default.xml"
        # Fixed repository-owned inspection settings, never downloaded report XML.
        # nosemgrep: python.lang.security.use-defused-xml-parse.use-defused-xml-parse
        profile = ElementTree.parse(profile_path)  # noqa: S314
        inspection = profile.find(".//inspection_tool[@class='PyCompatibilityInspection']")
        self.assertIsNotNone(inspection)
        versions = inspection.findall("./option[@name='ourVersions']/value/list/item")
        self.assertEqual(["3.13"], [item.get("itemvalue") for item in versions])
        settings_path = root / "services/python/django/quality/profiles_settings.xml"
        # Fixed repository-owned profile settings, never downloaded report XML.
        # nosemgrep: python.lang.security.use-defused-xml-parse.use-defused-xml-parse
        settings = ElementTree.parse(settings_path)  # noqa: S314
        name = settings.find(".//option[@name='PROJECT_PROFILE']")
        self.assertEqual("Project Default", name.get("value"))


if __name__ == "__main__":
    unittest.main()
