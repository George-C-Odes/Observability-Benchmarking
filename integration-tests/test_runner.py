"""Regression tests without a running stack: python -m unittest discover -s integration-tests -v."""

import base64
import importlib.util
import json
import os
import re
import shlex
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent


def load_module(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


RESULTS = load_module("results")
PARITY = load_module("parity")


def find_bash():
    """Select a literal installation path, never execute environment/PATH input."""
    candidates = (
        ("C:/Program Files/Git/usr/bin/bash.exe",)
        if sys.platform == "win32"
        else ("/bin/bash", "/usr/bin/bash")
    )
    requested = os.environ.get("BASH_TEST_BINARY")
    if requested and requested not in candidates:
        raise ValueError("BASH_TEST_BINARY must be one of: " + ", ".join(candidates))
    for candidate in candidates:
        if (not requested or requested == candidate) and Path(candidate).is_file():
            # Return the allowlist entry, not the environment-derived value.
            return candidate
    return None


class PayloadTests(unittest.TestCase):
    @staticmethod
    def run_results_cli(*args, input_text=None, check=True):
        return subprocess.run(
            [sys.executable, str(ROOT / "results.py"), *args],
            input=input_text,
            capture_output=True,
            encoding="utf-8",
            check=check,
        )

    def test_metric_names_can_differ_with_identical_other_labels(self):
        payload = {
            "status": "success",
            "data": {
                "resultType": "matrix",
                "result": [
                    {
                        "metric": {"__name__": "count_a", "service_name": "go"},
                        "values": [[99, "2"]],
                    },
                    {
                        "metric": {"__name__": "count_b", "service_name": "go"},
                        "values": [[99, "NaN"], [101, "3"]],
                    },
                ],
            },
        }
        RESULTS.check_payload("mimir", payload, "go", 100)
        with self.assertRaises(ValueError):
            RESULTS.check_payload("mimir", payload, "go", 102)

    def test_instant_query_evaluation_time_is_not_sample_freshness(self):
        payload = {
            "status": "success",
            "data": {
                "result": [
                    {"metric": {"service_name": "go"}, "value": [101, "3"]},
                ]
            },
        }
        with self.assertRaises(ValueError):
            RESULTS.check_payload("mimir", payload, "go", 100)

    def test_metrics_require_service_freshness_and_finite_value(self):
        for service, timestamp, value, passes in [
            ("go", 100, "2", True),
            ("other", 100, "2", False),
            ("go", 99, "2", False),
            ("go", 100, "NaN", False),
        ]:
            with self.subTest(service=service, timestamp=timestamp, value=value):
                payload = {
                    "status": "success",
                    "data": {
                        "result": [
                            {
                                "metric": {"service_name": service},
                                "values": [[timestamp, value]],
                            },
                        ]
                    },
                }
                if passes:
                    RESULTS.check_payload("mimir", payload, "go", 100)
                else:
                    with self.assertRaises(ValueError):
                        RESULTS.check_payload("mimir", payload, "go", 100)

    def test_logs_require_fresh_service_entries(self):
        payload = {
            "status": "success",
            "data": {
                "result": [
                    {
                        "stream": {"service_name": "go"},
                        "values": [[str(100 * 10**9), "goroutine"]],
                    },
                ]
            },
        }
        RESULTS.check_payload("loki", payload, "go", 100)
        for service, since in [("other", 100), ("go", 101)]:
            with self.assertRaises(ValueError):
                RESULTS.check_payload("loki", payload, service, since)

    def test_trace_requires_exact_id_service_and_fresh_span(self):
        trace = "ab" * 16
        for envelope in ["batches", "resourceSpans"]:
            for encoded_id in [trace, base64.b64encode(bytes.fromhex(trace)).decode()]:
                span = {"traceId": encoded_id, "startTimeUnixNano": str(100 * 10**9)}
                payload = {
                    envelope: [
                        {
                            "resource": {
                                "attributes": [
                                    {
                                        "key": "service.name",
                                        "value": {"stringValue": "go"},
                                    }
                                ]
                            },
                            "scopeSpans": [{"spans": [span]}],
                        }
                    ]
                }
                RESULTS.check_payload("tempo", payload, "go", 100, trace)
                for service, since, wanted in [
                    ("other", 100, trace),
                    ("go", 101, trace),
                    ("go", 100, "cd" * 16),
                ]:
                    with self.assertRaises(ValueError):
                        RESULTS.check_payload("tempo", payload, service, since, wanted)

    def test_empty_or_error_payloads_fail(self):
        for backend in ["mimir", "loki", "tempo"]:
            for payload in [
                {},
                {"status": "error"},
                {"status": "success", "data": {"result": []}},
            ]:
                with (
                    self.subTest(backend=backend, payload=payload),
                    self.assertRaises(ValueError),
                ):
                    RESULTS.check_payload(backend, payload, "go", 100)

    def test_wrk_requires_requests_and_no_errors(self):
        good = "  20 requests in 3.00s, 1KB read\nTransfer/sec: 100B\n"
        RESULTS.check_wrk(good)
        RESULTS.check_wrk(
            good + "Socket errors: connect 0, read 0, write 0, timeout 0\n"
        )
        for output in [
            "Transfer/sec: 0B\n",
            good.replace("20 requests", "0 requests"),
            good + "Non-2xx or 3xx responses: 20\n",
            good + "Socket errors: connect 0, read 1, write 0, timeout 0\n",
        ]:
            with self.subTest(output=output), self.assertRaises(ValueError):
                RESULTS.check_wrk(output)

    def test_check_cli_reports_invalid_telemetry_with_a_failing_exit_status(self):
        result = self.run_results_cli(
            "check",
            "loki",
            "go",
            "100",
            input_text=json.dumps({"status": "success", "data": {"result": []}}),
            check=False,
        )
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stdout, "")
        self.assertIn("no fresh log entries for go", result.stderr)

    def test_report_round_trips_diagnostics_and_exit_status(self):
        with tempfile.TemporaryDirectory() as directory:
            events = Path(directory) / "events.jsonl"
            report = Path(directory) / "report.json"
            configuration = Path(directory) / "configuration.json"
            config = self.run_results_cli("configuration", "services=go", "query=service=go")
            configuration.write_text(config.stdout, encoding="utf-8")
            message = 'quote " backslash \\ newline\ncontrol\t Unicode: λ'
            rows = []
            for status in ["passed", "failed", "skipped"]:
                result = self.run_results_cli(
                    "record", "test", "logs", "go", status, "1", input_text=message
                )
                rows.append(result.stdout)
            events.write_text("".join(rows), encoding="utf-8")
            self.run_results_cli(
                "report", str(events), str(report), "start", "143", "log", str(configuration)
            )
            payload = json.loads(report.read_text(encoding="utf-8"))
            self.assertEqual(
                (payload["passed"], payload["failed"], payload["skipped"]), (1, 1, 1)
            )
            self.assertEqual(payload["exit_code"], 143)
            self.assertEqual(payload["tests"][1]["message"], message)
            self.assertEqual(payload["configuration"], {"services": "go", "query": "service=go"})


START = 1000
END = 1010
SAMPLED = "0a" * 16
UNSAMPLED = ["0b" * 16, "0c" * 16]
UNTRACED = 200
REQUESTS = UNTRACED + 1 + len(UNSAMPLED)
SWITCHES_OFF = {"METRIC_MM_HTTP": "false", "METRIC_MM_JVM": "false", "METRIC_OTEL_RUNTIME": "false"}


class ParityPayloadTests(unittest.TestCase):
    """Each check gets a payload that passes and one for every form of the defect it targets."""

    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        self.write(
            "load",
            f"start={START * 10**9}\nend={END * 10**9}\nuntraced={UNTRACED}\n"
            f"sampled={SAMPLED}\nunsampled={','.join(UNSAMPLED)}\n",
        )
        environment = mock.patch.dict(os.environ, SWITCHES_OFF)
        environment.start()
        self.addCleanup(environment.stop)
        self.document = PARITY.load_contract()
        self.document["deviations"] = []

    def write(self, name, text):
        (self.directory / name).write_text(text, encoding="utf-8")

    def deviate(self, check, **actual):
        self.document["deviations"] = [
            {
                "services": ["go"],
                "check": check,
                "item": "4.4",
                "reason": "known difference",
                "actual": {name.replace("_", " "): value for name, value in actual.items()},
            }
        ]

    def evaluate(self, check, payload=None):
        actual = PARITY.CHECKS[check](
            self.document["contract"][check], PARITY.Load(self.directory), payload
        )
        return PARITY.compare(self.document, check, "go", actual)

    def assert_fails(self, check, payload, message):
        with self.assertRaisesRegex(ValueError, message):
            self.evaluate(check, payload)

    # Contract file

    def test_contract_rejects_invalid_deviations(self):
        valid = {
            "services": ["go"],
            "check": "spans",
            "item": "4.1",
            "reason": "why",
            "actual": {"other spans per request": 1.0},
        }
        self.document["deviations"] = [valid]
        PARITY.validate_contract(self.document, ["go"])
        for change, message in [
            ({"services": ["unknown"]}, "unknown service"),
            ({"services": []}, "unknown service"),
            ({"check": "unknown"}, "unknown check"),
            ({"reason": " "}, "missing reason"),
            ({"item": ""}, "missing item"),
            ({"actual": {}}, "missing actual"),
            ({"actual": {"spans": 1}}, "unknown values: spans"),
            ({"services": ["go", "go"]}, "listed twice"),
        ]:
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, message):
                self.document["deviations"] = [{**valid, **change}]
                PARITY.validate_contract(self.document, ["go"])
        self.document["deviations"] = [valid, valid]
        with self.assertRaisesRegex(ValueError, "listed twice"):
            PARITY.validate_contract(self.document, ["go"])

    def test_contract_requires_exactly_the_known_checks(self):
        del self.document["contract"]["spans"]
        with self.assertRaisesRegex(ValueError, "unknown or missing checks: spans"):
            PARITY.validate_contract(self.document, ["go"])

    # Spans

    @staticmethod
    def search(count=UNTRACED, kinds=("server",), start=START, extra=()):
        ids = [f"{number:032x}" for number in range(1, count + 1)] + list(extra)
        return {
            "traces": [
                {
                    "traceID": trace_id.lstrip("0"),
                    "spanSets": [
                        {
                            "matched": len(kinds),
                            "spans": [
                                {
                                    "startTimeUnixNano": str(start * 10**9),
                                    "attributes": [{"key": "kind", "value": {"stringValue": kind}}],
                                }
                                for kind in kinds
                            ],
                        }
                    ],
                }
                for trace_id in ids
            ]
        }

    def test_one_server_span_per_request_passes(self):
        # The requests with a traceparent do not count, although Tempo cuts off leading zeros.
        self.evaluate("spans", self.search(extra=[SAMPLED]))
        self.evaluate("spans", self.search(count=197))

    def test_tolerance_includes_its_limit(self):
        for actual, expected, tolerance, accepted in [
            (196 / 200, 1.0, 0.02, True),
            (204 / 200, 1.0, 0.02, True),
            (4 / 200, 0.0, 0.02, True),
            (195 / 200, 1.0, 0.02, False),
            (205 / 200, 1.0, 0.02, False),
            (5 / 200, 0.0, 0.02, False),
            (1.0 + 1e-12, 1.0, 0.0, False),
        ]:
            with self.subTest(actual=actual, tolerance=tolerance):
                self.assertEqual(PARITY.same(actual, expected, tolerance), accepted)

    def test_ten_percent_sampling_fails(self):
        self.assert_fails(
            "spans", self.search(count=20), r"go: server spans per request: 0\.10, expected 1\.00"
        )
        self.assert_fails("spans", {"traces": []}, r"server spans per request: 0\.00")

    def test_additional_spans_fail(self):
        self.assert_fails(
            "spans", self.search(kinds=("server", "internal")), r"other spans per request: 1\.00"
        )
        self.assert_fails(
            "spans", self.search(kinds=("server", "server")), r"server spans per request: 2\.00"
        )

    def test_spans_from_before_the_measurement_do_not_count(self):
        self.assert_fails("spans", self.search(start=START - 60), r"per request: 0\.00")

    def test_truncated_search_results_are_not_evaluated(self):
        payload = self.search()
        payload["traces"][0]["spanSets"][0]["matched"] = 30
        self.assert_fails("spans", payload, "Tempo returned only 1 spans")

    def test_unsampled_parent_must_not_be_exported(self):
        self.evaluate("unsampled", self.search())
        self.assert_fails(
            "unsampled", self.search(extra=UNSAMPLED[:1]), r"traces per unsampled request: 0\.50"
        )
        # Without any spans, the absence of the unsampled ones proves nothing.
        self.assert_fails("unsampled", {"traces": []}, "no spans of the measurement")

    def trace(self, names, kind="SPAN_KIND_SERVER"):
        attributes = [{"key": name, "value": {"stringValue": "x"}} for name in names]
        return {"batches": [{"scopeSpans": [{"spans": [{"kind": kind, "attributes": attributes}]}]}]}

    def test_server_span_needs_current_attribute_names(self):
        required = self.document["contract"]["attributes"]["required"]
        self.evaluate("attributes", self.trace([*required, "thread.id"]))
        self.assert_fails(
            "attributes", self.trace(required[1:]), "missing attributes: http.request.method, expected none"
        )
        self.assert_fails(
            "attributes", self.trace([*required, "http.method"]), "outdated attributes: http.method"
        )
        self.assert_fails("attributes", self.trace(required, "SPAN_KIND_INTERNAL"), "no server span")

    # Metrics

    @staticmethod
    def series(name, *samples, **labels):
        return {
            "metric": {"__name__": name, **labels},
            "values": [[time, str(value)] for time, value in samples],
        }

    @staticmethod
    def mimir(*series):
        return {"status": "success", "data": {"result": list(series)}}

    def names(self, *extra):
        required = self.document["contract"]["metrics"]["required"]
        return self.mimir(*(self.series(name, (END, 1)) for name in [*required, *extra]))

    def test_metric_set_accepts_the_common_instruments(self):
        self.evaluate(
            "metrics", self.names("http_server_request_duration_seconds_count", "process_cpu_usage")
        )

    def test_metric_set_reports_missing_and_additional_instruments(self):
        for payload, message in [
            (
                self.mimir(self.series("hello_request_count_total", (END, 1))),
                "missing metrics: http_server_request_duration_seconds_bucket",
            ),
            (self.names("jvm_memory_used_bytes", "jvm_gc_pause_seconds_sum"), r"unexpected metrics: jvm_\*,"),
            (
                self.names("http_server_requests_seconds_count", "http_server_requests_max_seconds"),
                "unexpected metrics: http_server_requests_seconds, expected",
            ),
            (self.names("vertx_http_server_requests_total"), "vertx_http_server_requests, expected"),
            (self.names("http_server_active_requests"), "http_server_active_requests"),
        ]:
            with self.subTest(message=message):
                self.assert_fails("metrics", payload, message)

    def test_metric_set_follows_the_compose_switches(self):
        payload = self.names("jvm_memory_used_bytes", "http_server_requests_seconds_count")
        with mock.patch.dict(os.environ, {"METRIC_MM_HTTP": "true", "METRIC_OTEL_RUNTIME": "true"}):
            self.evaluate("metrics", payload)

    def test_known_metric_differences_follow_the_switches(self):
        clean = {"missing metrics": [], "unexpected metrics": []}
        entry = {"check": "metrics", "reason": "known difference", "item": "4.2"}
        known = {
            "pekko-jvm": {**clean, "unexpected metrics": ["jvm_*"]},
            "vertx-jvm": {**clean, "unexpected metrics": ["http_server_requests_seconds", "jvm_*"]},
            "django-platform": {
                "missing metrics": ["http_server_request_duration_seconds_bucket"],
                "unexpected metrics": ["http_server_active_requests"],
            },
        }
        document = PARITY.load_contract()
        document["deviations"] = [
            {**entry, "services": [service], "actual": actual} for service, actual in known.items()
        ]
        switches = {"METRIC_MM_JVM": "jvm_", "METRIC_OTEL_RUNTIME": "jvm_", "METRIC_MM_HTTP": "http_"}
        for switch, drop in switches.items():
            with mock.patch.dict(os.environ, {switch: "true"}):
                for service, values in known.items():
                    rest = [n for n in values["unexpected metrics"] if drop not in n]
                    with self.subTest(switch=switch, service=service):
                        actual = {**values, "unexpected metrics": rest}
                        PARITY.compare(document, "metrics", service, actual)
        # With the switches off, or with another difference left, a stale entry still fails.
        with self.assertRaisesRegex(ValueError, "no longer occurs"):
            PARITY.compare(document, "metrics", "pekko-jvm", clean)
        with (
            mock.patch.dict(os.environ, {"METRIC_MM_HTTP": "true"}),
            self.assertRaisesRegex(ValueError, "no longer occurs"),
        ):
            PARITY.compare(document, "metrics", "django-platform", clean)

    def test_metrics_of_a_stopped_container_do_not_count(self):
        payload = self.names()
        payload["data"]["result"].append(self.series("jvm_threads_live", (START - 60, 1)))
        self.evaluate("metrics", payload)
        self.assert_fails("metrics", self.mimir(), "no fresh metrics")

    def test_counter_sums_the_increase_of_all_series(self):
        name = "hello_request_count_total"
        one = self.series(name, (START - 10, 7), (END + 5, 7 + REQUESTS))
        self.evaluate("counter", self.mimir(one))
        workers = [
            self.series(name, (START - 10, 7), (END + 5, 7 + REQUESTS - 50), pid="1"),
            # The first sample of a new series already includes requests.
            self.series(name, (START + 5, 20), (END + 5, 50), pid="2"),
            self.series(name, (START - 60, 900), pid="old container"),
        ]
        self.evaluate("counter", self.mimir(*workers))

    def test_counter_rejects_wrong_missing_or_early_values(self):
        name = "hello_request_count_total"
        for payload, message in [
            (self.mimir(self.series(name, (START - 10, 7), (END + 5, 8))), "counted per request"),
            (
                self.mimir(self.series(name, (START - 10, 0), (END + 5, 2 * REQUESTS))),
                r"counted per request: 2\.00",
            ),
            (self.mimir(self.series(name, (START - 10, 0), (END, REQUESTS))), "not exported after"),
            (self.mimir(), "no fresh hello.request.count"),
            ({"status": "error"}, "Mimir query failed"),
        ]:
            with self.subTest(message=message):
                self.assert_fails("counter", payload, message)

    # Logs and responses

    def test_requests_must_not_write_logs(self):
        def loki(count):
            values = [[str(START * 10**9), "line"]] * count
            return {"status": "success", "data": {"result": [{"stream": {}, "values": values}]}}

        self.evaluate("logs", {"status": "success", "data": {"result": []}})
        self.evaluate("logs", loki(2))
        self.assert_fails("logs", loki(REQUESTS), r"log records per request: 1\.00")
        self.assert_fails("logs", {"status": "error"}, "Loki query failed")

    def respond(self, body='"Hello"', content_type="application/json", extra="", untraced=1):
        load = (self.directory / "load").read_text(encoding="utf-8")
        self.write("load", re.sub("untraced=.*", f"untraced={untraced}", load))
        self.write("headers-0", f"HTTP/1.1 200 OK\nDate: now\nContent-Type: {content_type}\n{extra}\n")
        self.write("body-0-1", body)

    def test_response_must_be_a_plain_json_string(self):
        self.respond(content_type="application/json; charset=utf-8", extra="Server: gunicorn\n")
        self.evaluate("response")
        for change, message in [
            ({"body": "Hello"}, "valid JSON string: False"),
            ({"body": '{"a": 1}'}, "valid JSON string: False"),
            ({"content_type": "text/html"}, "content type: text/html"),
            ({"extra": "traceparent: 00-1\n"}, "unexpected headers: traceparent"),
        ]:
            with self.subTest(change=change):
                self.respond(**change)
                self.assert_fails("response", None, message)

    def test_every_response_is_checked(self):
        # Two requests to the first endpoint and one to the second.
        for wrong in ("body-0-1", "body-0-2", "body-1-1"):
            with self.subTest(wrong=wrong):
                self.respond(untraced=3)
                self.write("headers-1", "HTTP/1.1 200 OK\nContent-Type: application/json\n")
                for name in ("body-0-1", "body-0-2", "body-1-1"):
                    self.write(name, '"Hello"')
                self.evaluate("response")
                self.write(wrong, "Hello")
                self.assert_fails("response", None, "valid JSON string: False")

    def test_missing_body_fails(self):
        self.respond(untraced=2)
        self.assert_fails("response", None, "valid JSON string: False")

    def test_missing_response_files_fail(self):
        self.assert_fails("response", None, "no recorded responses")

    # Container and Compose

    @staticmethod
    def container(image_id="sha256:new", **changes):
        host = {
            "NanoCpus": 2 * 10**9,
            "Memory": 832 * 1024**2,
            "CpusetCpus": "0-15",
            "Ulimits": [{"Name": "nofile", "Hard": 1048576, "Soft": 1048576}],
            **changes,
        }
        image = PARITY.compose_services()["go"]["image"]
        return [{"HostConfig": host, "Image": image_id, "Config": {"Image": image}}]

    def compare_container(self, payload):
        limits = {"CORES_LIMIT": "2", "MEM_LIMIT": "832M", "CORES_PRIMARY": "0-15", "ULIMIT": "1048576"}
        with mock.patch.dict(os.environ, limits):
            actual = PARITY.check_container(None, "go", payload, "sha256:new")
            PARITY.compare(self.document, "container", "go", actual, PARITY.expected_container("go"))

    def test_container_must_match_compose(self):
        self.compare_container(self.container())
        old_tag = self.container()
        old_tag[0]["Config"]["Image"] = "go:0.0.1"
        for payload, message in [
            (self.container(NanoCpus=4 * 10**9), r"cpus: 4\.00, expected 2\.00"),
            (self.container(Memory=0), "memory: 0"),
            (self.container(CpusetCpus="0-3"), "cpuset: 0-3"),
            (self.container(Ulimits=None), "open files"),
            (self.container("sha256:old"), "image build: outdated, expected current"),
            (old_tag, "image: go:0.0.1"),
        ]:
            with self.subTest(message=message), self.assertRaisesRegex(ValueError, message):
                self.compare_container(payload)

    def test_unset_variables_use_the_compose_defaults(self):
        # Not zip(strict=True): the tests support Python 3.9.
        defaults = {
            "CORES_LIMIT": "3",
            "MEM_LIMIT": "1G",
            "CORES_PRIMARY": "",
            "ULIMIT": "9",
            "METRIC_MM_JVM": "true",
        }
        text = "\n".join(f"  a: &a ${{{key}:-{value}}}" for key, value in defaults.items())
        environment = {key: value for key, value in os.environ.items() if key not in defaults}
        services = {"go": {"image": "go:1"}}
        with (
            mock.patch.dict(os.environ, environment, clear=True),
            mock.patch.object(PARITY, "compose_variables", return_value={}),
            mock.patch.object(PARITY, "compose_text", return_value=text),
            mock.patch.object(PARITY, "compose_services", return_value=services),
        ):
            expected = PARITY.expected_container("go")
            self.assertTrue(PARITY.switched_on("METRIC_MM_JVM"))
            with self.assertRaisesRegex(ValueError, "UNKNOWN is not set"):
                PARITY.compose_variable("UNKNOWN")
        self.assertEqual(
            [expected[name] for name in ("cpus", "memory", "cpuset", "open files")],
            [3.0, 1024**3, "", 9],
        )

    def test_compose_settings_match_for_every_service(self):
        document = PARITY.load_contract()
        services = PARITY.compose_services()
        for service in PARITY.service_ids():
            with self.subTest(service=service):
                actual = PARITY.compose_settings(
                    service,
                    services[service]["environment"],
                    document["contract"]["compose"]["sampler_files"],
                )
                PARITY.compare(document, "compose", service, actual)

    def test_unset_batch_delays_use_the_sdk_defaults(self):
        actual = PARITY.compose_settings("go", {}, {})
        self.assertEqual((actual["span delay ms"], actual["log delay ms"]), (5000, 1000))

    def test_empty_shell_variable_hides_the_env_file(self):
        variables = {"CORES_PRIMARY": "0-15", "TAG": "file"}
        text = "x:\n  a: &a ${CORES_PRIMARY:-}\nservices:\n  go:\n    image: go:${TAG:-default}\n"
        with (
            mock.patch.dict(os.environ, {"CORES_PRIMARY": "", "TAG": ""}),
            mock.patch.object(PARITY, "compose_variables", return_value=variables),
            mock.patch.object(PARITY, "compose_text", return_value=text),
        ):
            self.assertEqual(PARITY.compose_variable("CORES_PRIMARY"), "")
            self.assertEqual(PARITY.compose_services()["go"]["image"], "go:default")

    def test_compose_settings_detect_each_difference(self):
        environment = PARITY.compose_services()["go"]["environment"]
        for key, value, message in [
            ("OTEL_TRACES_SAMPLER", "always_on", "sampler: always_on"),
            ("OTEL_TRACES_SAMPLER", "", "sampler: framework default"),
            ("OTEL_TRACES_SAMPLER_ARG", "0.1", r"sampler ratio: 0\.10"),
            ("OTEL_METRIC_EXPORT_INTERVAL", "30s", "metric interval ms: 30000"),
            ("OTEL_BSP_SCHEDULE_DELAY", "1000", "span delay ms: 1000"),
            ("OTEL_BLRP_MAX_QUEUE_SIZE", "4096", "log queue: 4096"),
            ("OTEL_BLRP_SCHEDULE_DELAY", "5000", "log delay ms: 5000, expected 1000"),
        ]:
            actual = PARITY.compose_settings("go", {**environment, key: value}, {})
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, message):
                PARITY.compare(self.document, "compose", "go", actual)

    def test_quarkus_settings_use_their_own_names_and_build_time_sampler(self):
        self.write("application.yml", "    traces:\n      enabled: true\n")
        files = {"quarkus-jvm": str(self.directory / "application.yml")}
        environment = {"QUARKUS_OTEL_TRACES_SAMPLER_ARG": "0.1", "OTEL_BSP_MAX_QUEUE_SIZE": "1"}
        actual = PARITY.compose_settings("quarkus-jvm", environment, files)
        self.assertEqual(actual["sampler"], "framework default")
        self.assertEqual(actual["sampler ratio"], 0.1)
        self.assertEqual(actual["span queue"], 2048)

    def test_compose_reader_resolves_anchors_variables_and_comments(self):
        text = """x-default-environment:
  interval: &shared_interval ${NOT_SET:-15s}
services:
  go:
    image: "go:${NOT_SET:-1}"  # comment
    environment:
      A: *shared_interval
      B: "two words" # comment
      # C: ignored
    ports:
      D: ignored
"""
        self.assertEqual(
            PARITY.compose_services(text),
            {"go": {"image": "go:1", "environment": {"A": "15s", "B": "two words"}}},
        )

    def test_event_loops_follow_the_cpu_limit(self):
        with mock.patch.dict(os.environ, {"CORES_LIMIT": "7"}):
            services = PARITY.compose_services()
        for service, name in {
            "vertx-jvm": "VERTX_EVENT_LOOP_SIZE",
            "quarkus-jvm": "QUARKUS_VERTX_EVENT_LOOPS_POOL_SIZE",
            "quarkus-native": "QUARKUS_VERTX_EVENT_LOOPS_POOL_SIZE",
            "micronaut-jvm": "MICRONAUT_NETTY_EVENT_LOOPS_DEFAULT_NUM_THREADS",
            "micronaut-native": "MICRONAUT_NETTY_EVENT_LOOPS_DEFAULT_NUM_THREADS",
            "go": "GOMAXPROCS",
            "django-reactive": "DJANGO_REACTIVE_WORKERS",
        }.items():
            with self.subTest(service=service):
                self.assertEqual(services[service]["environment"][name], "7")

    def test_spring_netty_io_threads_follow_the_cpu_limit(self):
        header, body = PARITY.compose_text().split("\nservices:\n", 1)
        for service, anchor in {
            "spring-jvm-netty": "default_spring_java_tool_options",
            "spring-native-netty": "default_native_java_options",
        }.items():
            with self.subTest(service=service):
                options = header.split(f"&{anchor}", 1)[1]
                options = re.split(r"\n  \w|\n\S", options, maxsplit=1)[0]
                self.assertRegex(
                    options,
                    r"(?m)^ +(- \")?-Dreactor\.netty\.ioWorkerCount=\$\{CORES_LIMIT:-2\}",
                )
                definition = body.split(f"\n  {service}:\n", 1)[1]
                definition = re.split(r"\n  [\w-]+:\n", definition, maxsplit=1)[0]
                self.assertRegex(definition, rf"(?m)^ +\w+: \*{anchor}$")

    def test_extra_http_metrics_are_off_unless_requested(self):
        with mock.patch.dict(os.environ, {"METRIC_MM_HTTP": ""}):
            services = PARITY.compose_services()
        for name, expected in {
            "MANAGEMENT_METRICS_ENABLE_HTTP_SERVER_REQUESTS": 6,
            "MICRONAUT_METRICS_BINDERS_WEB_ENABLED": 2,
            "METRIC_MM_HTTP": 1,
        }.items():
            with self.subTest(name=name):
                values = [s["environment"][name] for s in services.values() if name in s["environment"]]
                self.assertEqual(values, ["false"] * expected)

    def test_compose_reader_merges_shared_settings(self):
        text = """x-shared: &shared
  # comment
  A: 5000
  B: ${NOT_SET:-512}
x-other:
  C: 1
services:
  go:
    environment:
      B: own
      <<: *shared
  java:
    environment:
      <<: *shared
      A: later
    <<: *ignored
"""
        services = PARITY.compose_services(text)
        self.assertEqual(services["go"]["environment"], {"A": "5000", "B": "own"})
        self.assertEqual(services["java"]["environment"], {"A": "later", "B": "512"})

    def test_a_wrong_shared_batch_delay_is_detected(self):
        for name, value, message in [
            ("  OTEL_BSP_SCHEDULE_DELAY", "5000", "go: span delay ms: 7"),
            ("  QUARKUS_OTEL_BLRP_SCHEDULE_DELAY", "1000ms", "quarkus-jvm: log delay ms: 7"),
        ]:
            text = PARITY.compose_text().replace(f"\n{name}: {value}\n", f"\n{name}: 7\n")
            service = message.split(":", 1)[0]
            environment = PARITY.compose_services(text)[service]["environment"]
            files = self.document["contract"]["compose"]["sampler_files"]
            actual = PARITY.compose_settings(service, environment, files)
            with self.subTest(service=service), self.assertRaisesRegex(ValueError, message):
                PARITY.compare(self.document, "compose", service, actual)

    # Deviations and command line

    def test_accepted_deviation_passes_with_a_note(self):
        payload = self.search(kinds=("server", "internal"))
        self.deviate("spans", other_spans_per_request=1.0)
        self.assertIn("item 4.4: known difference", self.evaluate("spans", payload))

    def test_deviation_accepts_only_its_own_value_and_service(self):
        payload = self.search(kinds=("server", "internal", "internal"))
        self.deviate("spans", other_spans_per_request=1.0)
        self.assert_fails("spans", payload, r"2\.00, expected 1\.00 \(after the deviation")
        self.document["deviations"][0]["services"] = ["quarkus-jvm"]
        self.assert_fails(
            "spans", self.search(kinds=("server", "internal")), r"1\.00, expected 0\.00$"
        )

    def test_stale_deviation_fails(self):
        self.deviate("spans", other_spans_per_request=1.0)
        self.assert_fails("spans", self.search(), "no longer occurs; remove it from parity.json")

    def run_parity_cli(self, *args, payload=None):
        return subprocess.run(
            [sys.executable, str(ROOT / "parity.py"), *args],
            input="" if payload is None else json.dumps(payload),
            capture_output=True,
            encoding="utf-8",
            check=False,
        )

    def test_command_line_reports_results_through_its_exit_status(self):
        good = self.run_parity_cli("check", "spans", "go", str(self.directory), payload=self.search())
        self.assertEqual((good.returncode, good.stdout.strip()), (0, ""))
        bad = self.run_parity_cli(
            "check", "spans", "go", str(self.directory), payload=self.search(count=20)
        )
        self.assertEqual(bad.returncode, 1)
        self.assertIn("go: server spans per request: 0.10, expected 1.00", bad.stderr)
        image = self.run_parity_cli("image", "go").stdout.strip()
        self.assertTrue(image.startswith("go:"))
        ids = self.run_parity_cli("ids", "2").stdout.split()
        self.assertEqual([len(value) for value in ids], [32, 16, 32, 16])
        self.assertEqual(self.run_parity_cli("validate").returncode, 0)
        self.assertEqual(self.run_parity_cli("unknown").returncode, 1)

    def test_container_check_runs_from_the_command_line(self):
        payload = self.container("sha256:old")
        result = self.run_parity_cli(
            "check", "container", "go", str(self.directory), "sha256:new", payload=payload
        )
        self.assertEqual(result.returncode, 1)
        self.assertIn("image build: outdated", result.stderr)


class BashSelectionTests(unittest.TestCase):
    def test_defaults_use_fixed_platform_paths(self):
        for platform, expected in [
            ("win32", "C:/Program Files/Git/usr/bin/bash.exe"),
            ("linux", "/bin/bash"),
            ("darwin", "/bin/bash"),
        ]:
            with (
                self.subTest(platform=platform),
                mock.patch.object(sys, "platform", platform),
                mock.patch.dict(os.environ, {"PATH": "/untrusted"}, clear=True),
                mock.patch.object(Path, "is_file", return_value=True),
            ):
                self.assertEqual(find_bash(), expected)

    def test_unix_fallback_uses_second_fixed_path(self):
        with (
            mock.patch.object(sys, "platform", "linux"),
            mock.patch.dict(os.environ, {}, clear=True),
            mock.patch.object(Path, "is_file", side_effect=[False, True]),
        ):
            self.assertEqual(find_bash(), "/usr/bin/bash")

    def test_allowlisted_override_selects_literal_entry(self):
        with (
            mock.patch.object(sys, "platform", "linux"),
            mock.patch.dict(os.environ, {"BASH_TEST_BINARY": "/usr/bin/bash"}),
            mock.patch.object(Path, "is_file", return_value=True),
        ):
            self.assertEqual(find_bash(), "/usr/bin/bash")

    def test_untrusted_overrides_are_rejected_before_launch(self):
        for requested in [
            "bash",
            "/tmp/bash",
            "/bin/bash -c command",
            "/bin/bash; command",
            "/bin/../tmp/bash",
            "C:/untrusted/bash.exe",
        ]:
            with (
                self.subTest(requested=requested),
                mock.patch.dict(os.environ, {"BASH_TEST_BINARY": requested}),
                mock.patch.object(Path, "is_file", return_value=True) as is_file,
                mock.patch.object(subprocess, "run") as run,
                self.assertRaisesRegex(ValueError, "BASH_TEST_BINARY must be one of"),
            ):
                try:
                    BashTests.setUpClass()
                finally:
                    is_file.assert_not_called()
                    run.assert_not_called()

    def test_missing_bash_does_not_fall_back_to_path(self):
        with (
            mock.patch.dict(os.environ, {}, clear=True),
            mock.patch.object(Path, "is_file", return_value=False),
        ):
            self.assertIsNone(find_bash())

    def test_missing_override_does_not_select_another_installation(self):
        with (
            mock.patch.object(sys, "platform", "linux"),
            mock.patch.dict(os.environ, {"BASH_TEST_BINARY": "/usr/bin/bash"}),
            mock.patch.object(Path, "is_file", return_value=False),
        ):
            self.assertIsNone(find_bash())


def parity_mock(extra_metrics=(), **changes):
    """Shell functions that answer the parity requests for Go like the real stack does."""
    requests = 60
    sent = requests + 1 + 5
    contract = PARITY.load_contract()["contract"]
    required = contract["attributes"]["required"]
    metrics = contract["metrics"]["required"] + list(extra_metrics)
    # Timestamps far in the future are fresh whenever the test runs.
    series = {name: ParityPayloadTests.series(name, (9999999999, sent)) for name in metrics}
    expected = PARITY.expected_container("go")
    values = {
        "SEARCH": ParityPayloadTests.search(count=requests, start=9 * 10**9),
        "TRACE": {
            "batches": [
                {
                    "scopeSpans": [
                        {
                            "spans": [
                                {
                                    "kind": "SPAN_KIND_SERVER",
                                    "attributes": [
                                        {"key": name, "value": {"stringValue": "x"}} for name in required
                                    ],
                                }
                            ]
                        }
                    ]
                }
            ]
        },
        "METRICS": ParityPayloadTests.mimir(*series.values()),
        "COUNTER": ParityPayloadTests.mimir(series["hello_request_count_total"]),
        "LOGS": {"status": "success", "data": {"result": []}},
        "CONTAINER": [
            {
                "HostConfig": {
                    "NanoCpus": int(expected["cpus"] * 10**9),
                    "Memory": expected["memory"],
                    "CpusetCpus": expected["cpuset"],
                    "Ulimits": [
                        {
                            "Name": "nofile",
                            "Hard": expected["open files"],
                            "Soft": expected["open files"],
                        }
                    ],
                },
                "Image": "sha256:new",
                "Config": {"Image": expected["image"]},
            }
        ],
        **changes,
    }
    assignments = "\n".join(
        f"PARITY_{name}={shlex.quote(json.dumps(value))}" for name, value in values.items()
    )
    return (
        assignments
        + f"\nPARITY_HEADERS={shlex.quote('Content-Type: application/json' + chr(10))}\n"
        + f"export PARITY_REQUESTS={requests}\n"
        + """
PARITY_SETTLE=0 PARITY_EXPORT_DELAY=0
parity_curl() {
    local url=${*: -1} output='' header='' count=1 previous=''
    for argument in "$@"; do
        case $previous in --output) output=$argument ;; --dump-header) header=$argument ;; esac
        previous=$argument
    done
    case $url in
        */hello/*)
            printf '%s\n' "$*" >> "$TEMP_DIR/parity-requests"
            if [[ $url == *'#[1-'* ]]; then count=${url##*-}; count=${count%]}; fi
            [[ -z $header ]] || printf '%s' "$PARITY_HEADERS" > "$header"
            while ((count > 0)); do
                [[ $output == /dev/null ]] || printf '"Hello"' > "${output//#1/$count}"
                count=$((count - 1)); printf '%s\n' "${PARITY_STATUS:-200}"
            done
            return
            ;;
        */api/search) printf '%s' "$PARITY_SEARCH" > "$output" ;;
        */api/traces/*) printf '%s' "$PARITY_TRACE" > "$output" ;;
        */query)
            if [[ $* == *hello_request_count_total* ]]; then printf '%s' "$PARITY_COUNTER" > "$output"
            else printf '%s' "$PARITY_METRICS" > "$output"; fi
            ;;
        */query_range) printf '%s' "$PARITY_LOGS" > "$output" ;;
        *) printf OK > "$output" ;;
    esac
    printf 200
}
parity_docker() {
    case "$1 $2" in
        'image inspect') DOCKER_OUTPUT=sha256:new ;;
        'container inspect') DOCKER_OUTPUT=$PARITY_CONTAINER ;;
        *) DOCKER_OUTPUT=mock ;;
    esac
}
"""
    )


class BashTests(unittest.TestCase):
    # unittest discovers this lifecycle hook by its exact name.
    # noinspection PyPep8Naming
    @classmethod
    def setUpClass(cls):
        cls.bash = find_bash()
        if not cls.bash:
            raise unittest.SkipTest("Bash is unavailable")
        cls.functions = (
            f"source {shlex.quote((ROOT / 'run-integration-tests.sh').as_posix())}\n"
        )

    def shell(self, body, expected=0, real_records=False):
        with tempfile.TemporaryDirectory() as directory:
            # Git Bash recognizes C:/ paths; Linux uses the native absolute path.
            prelude = "\n".join(
                [
                    "export LC_ALL=C PATH=/usr/bin:/bin:$PATH",
                    "REQUEST_TIMEOUT=2 CONNECT_TIMEOUT=2 DOCKER_TIMEOUT=10 LOG_TIMEOUT=1 POLL_INTERVAL=0.01",
                    "TESTS_PASSED=0 TESTS_FAILED=0 TESTS_SKIPPED=0 CONTENT=GO",
                    "DOCKER_AVAILABLE=true DOCKER_ERROR='' FAIL_REASON='' BLUE='' NC=''",
                    f"TEMP_DIR={shlex.quote(Path(directory).as_posix())}",
                    f"SCRIPT_DIR={shlex.quote(ROOT.as_posix())}",
                    f"PYTHON={shlex.quote(Path(sys.executable).as_posix())}",
                    'EVENTS_FILE="$TEMP_DIR/events.jsonl"',
                    'OUTPUT_DIR="$TEMP_DIR/output"',
                    "" if real_records else "record_result() { :; }",
                ]
            )
            completed = subprocess.run(
                [self.bash, "--noprofile", "--norc", "-s"],
                check=False,
                input=self.functions + prelude + "\n" + body + "\n",
                text=True,
                capture_output=True,
                timeout=45,
                encoding="utf-8",
            )
            self.assertEqual(
                completed.returncode, expected, completed.stdout + completed.stderr
            )
            completed.reports = [
                json.loads(path.read_text(encoding="utf-8"))
                for path in Path(directory).glob("output/*.json")
            ]
        return completed

    def test_temporary_path_with_apostrophe_is_literal(self):
        temporary_directory = tempfile.TemporaryDirectory
        with mock.patch.object(
            tempfile,
            "TemporaryDirectory",
            side_effect=lambda: temporary_directory(prefix="shell's path "),
        ):
            self.shell('[[ $TEMP_DIR == *"shell\'s path "* ]]')

    def test_fallback_is_one_pass_without_failures(self):
        self.shell("""
curl() { if [[ ${*: -1} == */metrics ]]; then printf 404; else printf 200; fi; }
run_test fallback health go probe_any_health http://mock 200 '/metrics;/ready'
[[ $TESTS_PASSED == 1 && $TESTS_FAILED == 0 && $LAST_TEST_OK == true && -z $FAIL_REASON ]]
""")

    def test_unexpected_nonzero_is_counted_and_suite_continues(self):
        self.shell("""
run_test broken health go false
run_test working health go true
[[ $TESTS_PASSED == 1 && $TESTS_FAILED == 1 ]]
""")

    def test_curl_failure_preserves_diagnostics(self):
        self.shell("""
curl() { printf 'Connection refused' >&2; printf 000; return 7; }
if http_probe http://mock 200 ''; then exit 9; fi
[[ $FAIL_REASON == *'curl exit 7'* && $FAIL_REASON == *'Connection refused'* ]]
""")

    def test_content_is_literal_and_204_is_accepted(self):
        self.shell("""
curl() { printf 204; }
http_probe http://mock 200,204 ''
curl() { printf 'a.b' > "$TEMP_DIR/body"; printf 200; }
http_probe http://mock 200 'a.b'
if http_probe http://mock 200 'a.*b'; then exit 9; fi
""")

    def test_failed_request_cannot_pass_with_stale_logs(self):
        self.shell("""
docker_capture() { DOCKER_OUTPUT='2026-10-25T00:00:00.123456789Z'; }
curl() { return 7; }
probe_log() { exit 9; }
run_test request logs go test_runtime_log http://mock go goroutine
[[ $TESTS_FAILED == 1 && $TESTS_PASSED == 0 ]]
""")

    def test_log_poll_uses_boundary_and_one_capture(self):
        self.shell("""
captures=0
docker_capture() {
    captures=$((captures + 1))
    [[ $* == 'logs --since boundary --tail 200 go' ]]
    DOCKER_OUTPUT='normal stderr: goroutine thread'
}
probe_log go boundary goroutine
[[ $captures == 1 && -z $FAIL_REASON ]]
""")

    def test_docker_error_and_timeout_are_preserved(self):
        self.shell("""
timeout() { printf 'permission denied'; return 124; }
if docker_capture logs --since boundary go; then exit 9; fi
[[ $FAIL_REASON == *'exit 124'* && $FAIL_REASON == *'permission denied'* ]]
""")

    def test_docker_budget_is_independent_of_http_budget(self):
        self.shell("""
timeout() { printf '%s' "$*" > "$TEMP_DIR/timeout-args"; }
PROBE_TIMEOUT=1 POLL_DEADLINE=$((SECONDS + 20))
docker_capture version --format server
[[ $(<"$TEMP_DIR/timeout-args") == *'10s docker version'* ]]
""")

    def test_wsl_missing_socket_selects_local_windows_desktop(self):
        self.shell("""
DOCKER_AVAILABLE=false WSL_DISTRO_NAME=Ubuntu DOCKER_CLI=docker DOCKER_BIN='' DOCKER_HOST='' DOCKER_CONTEXT=''
command() { if [[ $* == '-v docker.exe' ]]; then printf '/windows path/docker.exe'; else builtin command "$@"; fi; }
docker_capture() {
    if [[ $DOCKER_CLI == docker ]]; then
        FAIL_REASON='dial unix:///var/run/docker.sock: no such file or directory'; return 1
    fi
    if [[ $1 == context ]]; then DOCKER_OUTPUT='npipe:////./pipe/dockerDesktopLinuxEngine'
    else
        [[ $DOCKER_FALLBACK_CONTEXT == desktop-linux ]] || return 9
        DOCKER_OUTPUT=29.10.0
    fi
}
probe_docker
[[ $DOCKER_AVAILABLE == true && $DOCKER_CLI == '/windows path/docker.exe' && $DOCKER_FALLBACK_CONTEXT == desktop-linux ]]
""")

    def test_wsl_fallback_respects_explicit_connection_choices(self):
        for setting in [
            "DOCKER_BIN=docker",
            "DOCKER_HOST=unix:///custom.sock",
            "DOCKER_CONTEXT=remote",
        ]:
            with self.subTest(setting=setting):
                self.shell(f"""
DOCKER_AVAILABLE=false WSL_DISTRO_NAME=Ubuntu DOCKER_CLI=docker DOCKER_BIN='' DOCKER_HOST='' DOCKER_CONTEXT=''
{setting}
docker_capture() {{ FAIL_REASON='unix:///var/run/docker.sock: no such file or directory'; return 1; }}
if probe_docker; then exit 9; fi
[[ $DOCKER_CLI == docker && $DOCKER_AVAILABLE == false ]]
""")

    def test_wsl_fallback_rejects_remote_windows_context(self):
        self.shell("""
DOCKER_AVAILABLE=false WSL_DISTRO_NAME=Ubuntu DOCKER_CLI=docker DOCKER_BIN='' DOCKER_HOST='' DOCKER_CONTEXT=''
command() { if [[ $* == '-v docker.exe' ]]; then printf docker.exe; else builtin command "$@"; fi; }
docker_capture() {
    if [[ $DOCKER_CLI == docker ]]; then FAIL_REASON='unix:///var/run/docker.sock: no such file or directory'; return 1; fi
    [[ $1 == context ]] || return 9
    DOCKER_OUTPUT='ssh://remote-engine'
}
if probe_docker; then exit 9; fi
[[ $DOCKER_CLI == docker && -z $DOCKER_FALLBACK_CONTEXT && $FAIL_REASON == *'not a local named pipe'* ]]
""")

    def test_wsl_without_windows_cli_explains_integration_fix(self):
        self.shell("""
DOCKER_AVAILABLE=false WSL_DISTRO_NAME=Ubuntu DOCKER_CLI=docker DOCKER_BIN='' DOCKER_HOST='' DOCKER_CONTEXT=''
command() { if [[ $* == '-v docker.exe' ]]; then return 1; else builtin command "$@"; fi; }
docker_capture() { FAIL_REASON='unix:///var/run/docker.sock: no such file or directory'; return 1; }
if probe_docker; then exit 9; fi
[[ $PROBE_FATAL == true && $FAIL_REASON == *'WSL Integration for Ubuntu'* ]]
""")

    def test_windows_client_context_and_crlf_are_handled(self):
        self.shell("""
DOCKER_CLI='/windows path/docker.exe' DOCKER_FALLBACK_CONTEXT=desktop-linux
timeout() {
    [[ $3 == '/windows path/docker.exe' && $4 == --context && $5 == desktop-linux ]] || return 9
    printf '2026-10-28T00:00:00Z\\r\\n'
}
docker_capture info --format '{{.SystemTime}}'
[[ $DOCKER_OUTPUT == 2026-10-28T00:00:00Z ]]
""")

    def test_permanent_query_errors_fail_without_retries(self):
        self.shell("""
curl() { printf 422; }
run_test invalid telemetry go poll_until 90 http_probe http://mock 200 ''
[[ $TEST_ATTEMPTS == 1 && $FAIL_REASON == 'Non-retryable failure:'* && $TESTS_FAILED == 1 ]]
""")

    def test_http_errors_preserve_retry_classification(self):
        self.shell("""
curl() { printf '%s' "$status"; }
for status in 400 401 403 405 422; do
    if http_probe http://mock 200 ''; then exit 9; fi
    [[ $PROBE_FATAL == true ]]
done
for status in 404 408 429 500 503; do
    if http_probe http://mock 200 ''; then exit 9; fi
    [[ $PROBE_FATAL == false ]]
done
""")

    def test_unknown_telemetry_backend_fails_before_requests_or_validation(self):
        self.shell("""
http_probe() { touch "$TEMP_DIR/http-called"; return 0; }
unexpected_python() { touch "$TEMP_DIR/python-called"; return 0; }
PYTHON=unexpected_python
HTTP_BODY='stale response'
if poll_until 90 probe_telemetry unknown go 100 trace marker; then exit 9; fi
[[ $TEST_ATTEMPTS == 1 && $PROBE_FATAL == true ]]
[[ $FAIL_REASON == 'Non-retryable failure: Unsupported telemetry backend: unknown' ]]
[[ ! -e "$TEMP_DIR/http-called" && ! -e "$TEMP_DIR/python-called" ]]
""")

    def test_all_telemetry_requests_are_seeded_before_polling(self):
        self.shell("""
mapfile -t SERVICES < "$SCRIPT_DIR/services.txt"
SERVICE_FILTER=go,django-platform GROUP_FILTER=telemetry seed_count=0 STARTUP_TIMEOUT=2 TELEMETRY_TIMEOUT=2
probe_any_health() { return 0; }
seed_telemetry() { seed_count=$((seed_count + 1)); TRACE_ID=$seed_count; TELEMETRY_SINCE=100; }
probe_telemetry() {
    [[ $seed_count == 2 ]] || return 9
    if [[ $2 == go ]]; then [[ $4 == 1 ]]; else [[ $4 == 2 ]]; fi
}
run_services
[[ $TESTS_PASSED == 10 && $TESTS_FAILED == 0 ]]
""")

    def test_delayed_log_is_polled(self):
        self.shell("""
attempts=0
docker_capture() {
    attempts=$((attempts + 1)); DOCKER_OUTPUT='unrelated background message'
    if ((attempts > 1)); then DOCKER_OUTPUT='goroutine thread'; fi
}
poll_until 2 probe_log go boundary goroutine
[[ $attempts == 2 ]]
""")

    def test_slow_first_health_path_does_not_starve_fallback(self):
        self.shell("""
REQUEST_TIMEOUT=1
curl() {
    if [[ ${*: -1} == */metrics ]]; then sleep 1; return 28; fi
    printf 200
}
run_test fallback health go poll_until 4 probe_any_health http://mock 200 '/metrics;/ready'
[[ $TESTS_PASSED == 1 && $TESTS_FAILED == 0 ]]
""")

    def test_poll_sleep_is_capped_by_deadline(self):
        self.shell("""
POLL_INTERVAL=60
started=$SECONDS
if poll_until 1 false; then exit 9; fi
((SECONDS - started <= 2))
""")

    def test_exact_filters_and_invalid_options(self):
        self.shell("""
SERVICE_FILTER=go,quarkus-jvm GROUP_FILTER=logs
service_selected go
if service_selected not-a-service; then exit 9; fi
if group_selected telemetry; then exit 9; fi
""")
        self.shell("main --groups invalid", expected=2)
        self.shell("main --services unknown", expected=2)
        self.shell("main --groups logs,", expected=2)
        self.shell("main --services", expected=2)

    def test_service_table_covers_all_benchmark_endpoints(self):
        rows = [
            line.split("|")
            for line in (ROOT / "services.txt").read_text().splitlines()
            if line and not line.startswith("#")
        ]
        targets = (ROOT.parent / "config/benchmark-targets.txt").read_text(
            encoding="utf-8"
        )
        # Compare local Compose HTTP targets; these URL strings are never fetched.
        # noinspection HttpUrlsUsage
        actual = {
            f"http://{row[0]}:8080{spec.split('~')[0]}"
            for row in rows
            for spec in row[6].split(";")
            if spec.startswith("/hello/")
        }
        # noinspection HttpUrlsUsage
        expected = {line for line in targets.splitlines() if line.startswith("http://")}
        self.assertEqual(actual, expected)
        self.assertEqual(len(rows), 25)

    def test_main_filters_services_and_writes_report(self):
        result = self.shell(
            """
curl() {
    [[ ${*: -1} == http://localhost:9080/* ]] || return 9
    printf 'Hello from GO' > "$TEMP_DIR/body"; printf 200
}
main --services go --groups deployment
""",
            real_records=True,
        )
        self.assertEqual(len(result.reports), 1)
        report = result.reports[0]
        self.assertEqual(
            (
                report["passed"],
                report["failed"],
                report["skipped"],
                report["exit_code"],
            ),
            (2, 0, 0, 0),
        )
        self.assertEqual({test["service"] for test in report["tests"]}, {"go"})
        self.assertEqual(report["configuration"]["DOCKER_TIMEOUT"], "10")
        self.assertTrue(all(test["attempts"] >= 1 for test in report["tests"]))

    def test_one_docker_failure_skips_dependent_checks(self):
        result = self.shell(
            """
curl() { printf GO > "$TEMP_DIR/body"; printf 200; }
probe_docker() { FAIL_REASON='permission denied'; PROBE_FATAL=true; return 1; }
main --services go --groups logs,wrk2
""",
            expected=1,
            real_records=True,
        )
        report = result.reports[0]
        self.assertEqual(
            (report["passed"], report["failed"], report["skipped"]), (2, 1, 2)
        )
        failures = [test for test in report["tests"] if test["status"] == "failed"]
        self.assertEqual(failures[0]["group"], "preflight")
        self.assertEqual(failures[0]["attempts"], 1)
        self.assertTrue(
            all(
                test["attempts"] == 0
                for test in report["tests"]
                if test["status"] == "skipped"
            )
        )

    def test_wrk_timeout_cannot_be_shorter_than_workload(self):
        self.shell("DOCKER_TIMEOUT=2; main --groups wrk2", expected=2)

    def test_main_failure_reports_skipped_dependents(self):
        result = self.shell(
            """
STARTUP_TIMEOUT=1
curl() { printf 'connection refused' >&2; return 7; }
main --services go --groups deployment,telemetry
""",
            expected=1,
            real_records=True,
        )
        report = result.reports[0]
        self.assertEqual(
            (
                report["passed"],
                report["failed"],
                report["skipped"],
                report["exit_code"],
            ),
            (0, 1, 5, 1),
        )

    def test_main_interruption_still_writes_report(self):
        result = self.shell(
            """
run_services() { kill -TERM $$; }
main --services go --groups health
""",
            expected=143,
            real_records=True,
        )
        self.assertEqual(result.reports[0]["exit_code"], 143)

    def test_logging_failure_is_reflected_in_report_and_exit_code(self):
        result = self.shell(
            """
curl() { printf 'GO' > "$TEMP_DIR/body"; printf 200; }
tee() { cat > /dev/null; return 1; }
main --services go --groups deployment
""",
            expected=2,
            real_records=True,
        )
        self.assertEqual(result.reports[0]["exit_code"], 2)

    def run_parity_group(self, body="", expected=0, **changes):
        result = self.shell(
            parity_mock(**changes)
            + 'curl() { parity_curl "$@"; }\ndocker_capture() { parity_docker "$@"; }\n'
            + "export TELEMETRY_TIMEOUT=1 REQUEST_TIMEOUT=1\n"
            + body
            + "\nmain --services go --groups parity\n",
            expected=expected,
            real_records=True,
        )
        return {
            test["name"].rpartition(" ")[2]: test
            for test in result.reports[0]["tests"]
            if test["group"] == "parity"
        }

    def test_parity_group_passes_for_a_matching_service(self):
        tests = self.run_parity_group()
        self.assertEqual(set(tests), {"load", *PARITY.CHECKS} - {"compose"})
        self.assertEqual({test["status"] for test in tests.values()}, {"passed"})

    def test_parity_group_reports_an_accepted_deviation(self):
        deviation = {
            "services": ["go"],
            "check": "metrics",
            "item": "4.4",
            "reason": "known difference",
            "actual": {"unexpected metrics": ["http_server_active_requests"]},
        }
        # Runs parity.py with this deviation, so that the test needs no real one.
        planted = f"""
import sys
sys.path.insert(0, sys.argv.pop(1))
import parity
document = parity.load_contract()
document["deviations"] = [{deviation!r}]
parity.load_contract = lambda: document
sys.exit(parity.main(sys.argv[1:]))
"""
        body = (
            f"REAL_PYTHON=$PYTHON PYTHON=planted_python PLANTED={shlex.quote(planted)}\n"
            """
planted_python() {
    if [[ $1 == */parity.py ]]; then "$REAL_PYTHON" -c "$PLANTED" "${1%/*}" "${@:2}"
    else "$REAL_PYTHON" "$@"; fi
}
"""
        )
        tests = self.run_parity_group(body, extra_metrics=["http_server_active_requests"])
        self.assertEqual({test["status"] for test in tests.values()}, {"passed"})
        self.assertIn("Accepted deviation", tests["metrics"]["message"])

    def test_parity_group_reports_lost_spans(self):
        tests = self.run_parity_group(
            expected=1, SEARCH=ParityPayloadTests.search(count=6, start=9 * 10**9)
        )
        failed = [name for name, test in tests.items() if test["status"] == "failed"]
        self.assertEqual(failed, ["spans"])
        self.assertIn("0.10, expected 1.00", tests["spans"]["message"])

    def test_parity_checks_get_one_attempt_after_the_shared_deadline(self):
        # The one-second deadline leaves less time than one request may take.
        tests = self.run_parity_group(
            "REQUEST_TIMEOUT=2 POLL_INTERVAL=0.01", expected=1, SEARCH={"traces": []}
        )
        self.assertEqual([tests[name]["attempts"] for name in ("spans", "unsampled")], [1, 1])

    def test_old_curl_skips_parity_only_in_a_run_of_all_groups(self):
        old = parity_mock() + """
curl() { if [[ $1 == --rate ]]; then return 2; fi; parity_curl "$@"; }
docker_capture() { parity_docker "$@"; }
"""
        self.shell(old + "main --services go --groups health,parity", expected=2)
        # Shorten the run to the relevant group; it still counts as a run of all groups.
        result = self.shell(
            old + "ALL_GROUPS=health,parity\nmain --services go", real_records=True
        )
        parity = [test for test in result.reports[0]["tests"] if test["group"] == "parity"]
        self.assertEqual(len(parity), 9)
        self.assertEqual({test["status"] for test in parity}, {"skipped"})
        self.assertIn("curl 7.84", parity[0]["message"])

    def test_parity_load_failure_skips_the_checks(self):
        # The readiness request must still succeed.
        tests = self.run_parity_group("PARITY_STATUS=503", expected=1)
        self.assertIn("503", tests["load"]["message"])
        self.assertEqual(
            {test["status"] for name, test in tests.items() if name != "load"}, {"skipped"}
        )

    def test_termination_stops_a_running_parity_load(self):
        for phase in ("--rate", "traceparent"):
            with self.subTest(phase=phase):
                self.terminate_during(phase)

    def terminate_during(self, phase):
        # Neither the report nor the services should wait for the rest of the load.
        started = time.monotonic()
        result = self.shell(
            parity_mock()
            + f"export PHASE={phase}\n"
            + """
# An executable, because Bash treats signals to functions differently.
mkdir -p "$TEMP_DIR/bin" "$OUTPUT_DIR"
cat > "$TEMP_DIR/bin/curl" <<'SCRIPT'
#!/bin/bash
if [[ $* == *"$PHASE"*/hello/* ]]; then
    trap 'printf "{\\"request\\": \\"stopped\\"}" > "$OUTPUT_DIR/request.json"; exit 143' TERM
    sleep 0.5; kill -TERM "$RUNNER"
    for _ in {1..200}; do sleep 0.1; done
fi
while (($# > 0)); do if [[ $1 == --output ]]; then printf OK > "$2"; fi; shift; done
printf 200
SCRIPT
chmod +x "$TEMP_DIR/bin/curl"
# PATH needs the Unix form of a Windows path. The URL keeps a real curl away from real services.
export PATH="$(cd "$TEMP_DIR/bin" && pwd):$PATH" OUTPUT_DIR RUNNER=$$ GO_URL=http://127.0.0.1:1
docker_capture() { parity_docker "$@"; }
main --services go --groups parity
""",
            expected=143,
            real_records=True,
        )
        self.assertLess(time.monotonic() - started, 15)
        self.assertIn({"request": "stopped"}, result.reports)
        self.assertIn(143, [report.get("exit_code") for report in result.reports])

    def test_parity_load_covers_every_endpoint_without_trace_context(self):
        self.shell(
            parity_mock()
            + """
curl() { parity_curl "$@"; }
PARITY_RATE=20
mkdir "$TEMP_DIR/load"
send_parity_load "$TEMP_DIR/load" http://mock /hello/platform /hello/virtual
check_parity_load "$TEMP_DIR/load"
grep -q '^untraced=60$' "$TEMP_DIR/load/load"
[[ $(grep -c 'traceparent' "$TEMP_DIR/parity-requests") == 6 ]]
[[ $(grep -c 'traceparent: 00-.*-00 ' "$TEMP_DIR/parity-requests") == 5 ]]
[[ $(grep -v 'traceparent' "$TEMP_DIR/parity-requests" | grep -c -- '--rate 20/s') == 2 ]]
[[ -s $TEMP_DIR/load/headers-1 ]]
bodies=("$TEMP_DIR"/load/body-*)
((${#bodies[@]} == 60))
"""
        )

    def test_parity_load_size_is_validated(self):
        for value in ("59", "2001", "many"):
            with self.subTest(value=value):
                self.shell(f"PARITY_REQUESTS={value} main --groups parity", expected=2)

    def test_all_groups_with_mocked_stack(self):
        result = self.shell(
            parity_mock()
            + """
curl() {
    # Parity comes after the other service checks; its directory marks that phase.
    if [[ -d $TEMP_DIR/parity ]]; then parity_curl "$@"; return; fi
    local url=${*: -1} body='GO'
    case $url in
        */prometheus/api/v1/query)
            [[ $* != *'timestamp('* && $* == *'query={service_name='* && $* == *'X-Scope-OrgID: anonymous'* ]] || return 9
            body='{"status":"success","data":{"result":[{"metric":{"service_name":"go"},"values":[['"$TELEMETRY_SINCE"',"1"]]}]}}'
            ;;
        */loki/api/v1/query_range)
            [[ $* == *'start='* && $* == *'goroutine'* ]] || return 9
            body='{"status":"success","data":{"result":[{"stream":{"service_name":"go"},"values":[["'"$TELEMETRY_SINCE"'000000000","goroutine"]]}]}}'
            ;;
        */api/traces/*)
            [[ $url == */"$TRACE_ID" ]] || return 9
            body='{"batches":[{"resource":{"attributes":[{"key":"service.name","value":{"stringValue":"go"}}]},"scopeSpans":[{"spans":[{"traceId":"'"$TRACE_ID"'","startTimeUnixNano":"'"$TELEMETRY_SINCE"'000000000"}]}]}]}'
            ;;
    esac
    printf '%s' "$body" > "$TEMP_DIR/body"; printf 200
}
docker_capture() {
    case $1 in
        version|info)
            if [[ $* == *SystemTime* ]]; then DOCKER_OUTPUT='2026-10-25T00:00:00.123456789Z'
            else DOCKER_OUTPUT=mock; fi
            ;;
        logs) [[ $* == *'--since 2026-10-25T'* ]] || return 9; DOCKER_OUTPUT='goroutine thread' ;;
        image|container) parity_docker "$@" ;;
        exec) DOCKER_OUTPUT=$'20 requests in 3.00s, 1KB read\\nTransfer/sec: 100B' ;;
    esac
}
main --services go
""",
            real_records=True,
        )
        report = result.reports[0]
        self.assertEqual(
            (report["passed"], report["failed"], report["skipped"]), (28, 0, 0)
        )
        self.assertEqual(
            {test["group"] for test in report["tests"]},
            {"stack", "health", "deployment", "logs", "telemetry", "parity", "wrk2", "preflight"},
        )


if __name__ == "__main__":
    unittest.main()
