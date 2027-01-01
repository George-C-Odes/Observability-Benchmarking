#!/usr/bin/env python3
"""Compare benchmark services with the contract in parity.json (standard library only).

The Bash runner sends the requests and fetches the payloads; this module only evaluates them.
"""

import json
import os
import re
import sys
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent
COMPOSE = ROOT.parent / "compose"
NANOSECONDS = 10**9
# No requests are sent for longer than this before a measurement, so it can absorb clock skew.
CLOCK_MARGIN = 3
UNEXPECTED_METRICS = "unexpected metrics"
# Series names of one instrument: histogram parts, Micrometer maxima and counter totals.
SERIES_SUFFIX = re.compile(r"(_bucket|_count|_sum|_total|_max(?=_seconds$|$))")


# ---------------------------------------------------------------- contract


def service_ids():
    lines = (ROOT / "services.txt").read_text(encoding="utf-8").splitlines()
    return [line.split("|")[0] for line in lines if line and not line.startswith("#")]


def validate_deviation(deviation, contract, services):
    """Raise ValueError if an entry is incomplete or names something that does not exist."""
    check, affected = deviation.get("check"), deviation.get("services") or []
    actual = deviation.get("actual")
    if not affected or set(affected) - set(services):
        raise ValueError("unknown service")
    if check not in contract:
        raise ValueError("unknown check")
    for field in ("reason", "item"):
        if not str(deviation.get(field, "")).strip():
            raise ValueError("missing " + field)
    if not isinstance(actual, dict) or not actual:
        raise ValueError("missing actual values")
    wrong = set(actual) - set(contract[check]["expected"])
    if wrong:
        raise ValueError("unknown values: " + ", ".join(sorted(wrong)))


def validate_contract(document, services):
    """Reject anything that would silently disable a check."""
    contract = document["contract"]
    unknown = set(contract) ^ set(CHECKS)
    if unknown:
        raise ValueError("parity.json: unknown or missing checks: " + ", ".join(sorted(unknown)))
    seen = set()
    for deviation in document["deviations"]:
        try:
            validate_deviation(deviation, contract, services)
            keys = [(service, deviation["check"]) for service in deviation["services"]]
            if len(set(keys)) < len(keys) or seen & set(keys):
                raise ValueError("listed twice")
        except ValueError as error:
            affected = "/".join(map(str, deviation.get("services") or ["(no service)"]))
            name = f"parity.json: deviation {affected}: {deviation.get('check')}"
            raise ValueError(f"{name}: {error}") from error
        seen.update(keys)
    return document


def load_contract(path=ROOT / "parity.json"):
    return validate_contract(json.loads(path.read_text(encoding="utf-8")), service_ids())


def same(actual, expected, tolerance):
    numbers = (int, float)
    if isinstance(expected, bool) or not isinstance(expected, numbers) or not isinstance(actual, numbers):
        return actual == expected
    # The margin keeps the limit itself inside: 196/200 differs from 1 by slightly more than 0.02.
    return abs(actual - expected) <= (tolerance + 1e-9 if tolerance else 0)


def find_deviation(document, check, service):
    """Return the deviation to judge, or None."""
    contract = document["contract"][check]
    for deviation in document["deviations"]:
        if deviation["check"] == check and service in deviation["services"]:
            break
    else:
        return None
    if check != "metrics":
        return deviation
    # A metric that is switched on is not measured as unexpected, so do not expect it here either.
    actual = dict(deviation["actual"])
    actual[UNEXPECTED_METRICS] = judged_metrics(contract, actual.get(UNEXPECTED_METRICS, []))
    if all(contract["expected"][name] == value for name, value in actual.items()):
        return None
    return {**deviation, "actual": actual}


def compare(document, check, service, actual, expected=None):
    """Return a note for an accepted deviation; raise ValueError for any other difference."""
    contract = document["contract"][check]
    expected = contract["expected"] if expected is None else expected
    tolerance = contract.get("tolerance", 0)
    deviation = find_deviation(document, check, service)
    accepted = {**expected, **(deviation["actual"] if deviation else {})}
    problems = [
        f"{service}: {name}: {show(actual[name])}, expected {show(wanted)}"
        for name, wanted in accepted.items()
        if not same(actual[name], wanted, tolerance)
    ]
    if deviation and all(same(actual[name], wanted, tolerance) for name, wanted in expected.items()):
        raise ValueError(
            f"{service}: the deviation for '{check}' no longer occurs; remove it from parity.json"
            f" (item {deviation['item']})"
        )
    if problems:
        suffix = f" (after the deviation for item {deviation['item']})" if deviation else ""
        raise ValueError("; ".join(problems) + suffix)
    if deviation:
        return f"Accepted deviation, item {deviation['item']}: {deviation['reason']}"
    return ""


def show(value):
    if isinstance(value, float):
        return f"{value:.2f}"
    if isinstance(value, list):
        return ", ".join(map(str, value)) or "none"
    return str(value)


# ---------------------------------------------------------------- measured values


class Load:
    """What the runner sent to one service, from the files in its directory."""

    def __init__(self, directory):
        self.directory = Path(directory)
        lines = (self.directory / "load").read_text(encoding="utf-8").splitlines()
        values = dict(line.split("=", 1) for line in lines)
        self.start = int(values["start"]) / NANOSECONDS
        self.end = int(values["end"]) / NANOSECONDS
        self.untraced = int(values["untraced"])
        self.sampled = values["sampled"]
        self.unsampled = values["unsampled"].split(",")
        self.requests = self.untraced + 1 + len(self.unsampled)


def parse_headers(text):
    """Return the header names and the content types of a curl --dump-header file."""
    names, types = set(), set()
    for line in text.splitlines():
        name, separator, value = line.partition(":")
        if separator and not line.startswith("HTTP/"):
            names.add(name.strip().lower())
            if name.strip().lower() == "content-type":
                types.add(value.split(";")[0].strip().lower())
    return names, types


def is_json_string(text):
    try:
        return isinstance(json.loads(text), str)
    except ValueError:
        return False


def check_response(contract, load, _payload):
    names, types = set(), set()
    for path in sorted(load.directory.glob("headers-*")):
        found, kinds = parse_headers(path.read_text(encoding="latin-1"))
        names |= found
        types |= kinds or {"none"}
    bodies = [path.read_text(encoding="utf-8") for path in load.directory.glob("body-*")]
    if not types:
        raise ValueError("no recorded responses")
    return {
        "content type": ", ".join(sorted(types)),
        # Some curl versions write no file for an empty body.
        "valid JSON string": len(bodies) == load.untraced and all(map(is_json_string, bodies)),
        "unexpected headers": sorted(names - set(contract["allowed_headers"])),
    }


def attribute_map(attributes):
    return {a.get("key"): next(iter(a.get("value", {}).values()), None) for a in attributes}


def searched_spans(payload, load):
    """Yield (trace ID, span kind) for each span of the measurement in a Tempo search result."""
    earliest = (load.start - CLOCK_MARGIN) * NANOSECONDS
    for trace in payload.get("traces", []):
        # Tempo leaves out leading zeros.
        trace_id = trace["traceID"].lower().zfill(32)
        for span_set in trace.get("spanSets", []):
            spans = span_set.get("spans", [])
            if len(spans) != int(span_set.get("matched", len(spans))):
                raise ValueError(f"Tempo returned only {len(spans)} spans of trace {trace_id}")
            for span in spans:
                if int(span["startTimeUnixNano"]) >= earliest:
                    yield trace_id, attribute_map(span.get("attributes", [])).get("kind")


def check_spans(_contract, load, payload):
    forced = {load.sampled, *load.unsampled}
    kinds = [kind for trace_id, kind in searched_spans(payload, load) if trace_id not in forced]
    server = kinds.count("server")
    return {
        "server spans per request": server / load.untraced,
        "other spans per request": (len(kinds) - server) / load.untraced,
    }


def check_unsampled(_contract, load, payload):
    found = {trace_id for trace_id, _ in searched_spans(payload, load)}
    if not found - set(load.unsampled):
        raise ValueError("no spans of the measurement in Tempo yet")
    return {"traces per unsampled request": len(found & set(load.unsampled)) / len(load.unsampled)}


def check_attributes(contract, _load, payload):
    names = set()
    for batch in payload.get("batches", payload.get("resourceSpans", [])):
        for scope in batch.get("scopeSpans", []):
            for span in scope.get("spans", []):
                if span.get("kind") in ("SPAN_KIND_SERVER", 2):
                    names |= set(attribute_map(span.get("attributes", [])))
    if not names:
        raise ValueError("no server span with attributes in the trace")
    return {
        "missing attributes": sorted(set(contract["required"]) - names),
        "outdated attributes": sorted(names & set(contract["outdated"])),
    }


def fresh_series(payload, load):
    """Series of a Prometheus range vector that have samples after the measurement started."""
    if payload.get("status") != "success":
        raise ValueError("Mimir query failed")
    for series in payload.get("data", {}).get("result", []):
        samples = [(float(time), float(value)) for time, value in series.get("values", [])]
        if samples and samples[-1][0] > load.start:
            yield series["metric"], samples


def judged_metrics(contract, unexpected):
    """Leave out the metrics that the Compose switches ask for."""
    allow_http = any(switched_on(key) for key in contract["http_switches"])
    allow_jvm = any(switched_on(key) for key in contract["jvm_switches"])
    return sorted(
        name
        for name in unexpected
        if not (allow_jvm if name.startswith("jvm_") else allow_http)
    )


def check_metrics(contract, load, payload):
    names = {metric["__name__"] for metric, _ in fresh_series(payload, load)}
    if not names:
        raise ValueError("no fresh metrics in Mimir yet")
    unexpected = {
        SERIES_SUFFIX.sub("", name)
        for name in names
        if "http_server" in name and not name.startswith(contract["http_duration"])
    }
    if any(name.startswith("jvm_") for name in names):
        # Which jvm.* series exist depends on garbage collections, so report the family.
        unexpected.add("jvm_*")
    return {
        "missing metrics": sorted(set(contract["required"]) - names),
        UNEXPECTED_METRICS: judged_metrics(contract, unexpected),
    }


def check_counter(_contract, load, payload):
    """Sum last minus first over all series: Django has one per worker process."""
    increase, complete = 0.0, False
    for _metric, samples in fresh_series(payload, load):
        # A series that appears during the measurement started from nothing.
        before = [value for time, value in samples if time <= load.start - CLOCK_MARGIN]
        increase += samples[-1][1] - (before[-1] if before else 0)
        if samples[-1][0] < load.end + CLOCK_MARGIN:
            raise ValueError("hello.request.count was not exported after the last request yet")
        complete = True
    if not complete:
        raise ValueError("no fresh hello.request.count in Mimir yet")
    return {"counted per request": increase / load.requests}


def check_logs(_contract, load, payload):
    if payload.get("status") != "success":
        raise ValueError("Loki query failed")
    streams = payload.get("data", {}).get("result", [])
    return {"log records per request": sum(len(s.get("values", [])) for s in streams) / load.requests}


def check_container(_contract, service, payload, image_id):
    """Evaluate one `docker inspect` result."""
    container = payload[0]
    host = container["HostConfig"]
    files = next((u for u in host.get("Ulimits") or [] if u["Name"] == "nofile"), {})
    return {
        "cpus": host["NanoCpus"] / 10**9,
        "memory": host["Memory"],
        "cpuset": host["CpusetCpus"],
        "open files": files.get("Hard") if files.get("Hard") == files.get("Soft") else files,
        "image": container["Config"]["Image"],
        "image build": "current" if container["Image"] == image_id else "outdated",
    }


def expected_container(service):
    return {
        "cpus": float(compose_variable("CORES_LIMIT")),
        "memory": parse_bytes(compose_variable("MEM_LIMIT")),
        "cpuset": compose_variable("CORES_PRIMARY"),
        "open files": int(compose_variable("ULIMIT")),
        "image": compose_services()[service]["image"],
        "image build": "current",
    }


CHECKS = {
    "response": check_response,
    "spans": check_spans,
    "unsampled": check_unsampled,
    "attributes": check_attributes,
    "metrics": check_metrics,
    "counter": check_counter,
    "logs": check_logs,
    "container": check_container,
    "compose": None,
}


# ---------------------------------------------------------------- Compose settings


def strip_scalar(text):
    """Remove the comment and quotes of a one-line YAML scalar."""
    text = text.strip()
    if text[:1] in ('"', "'"):
        return text[1 : text.index(text[0], 1)]
    return text.partition(" #")[0].strip()


def compose_text():
    return (COMPOSE / "docker-compose.yml").read_text(encoding="utf-8")


def compose_variables():
    lines = (COMPOSE / ".env").read_text(encoding="utf-8").splitlines()
    pairs = (line.split(":", 1) for line in lines if re.match(r"[A-Z_]+:", line))
    return {key: strip_scalar(value) for key, value in pairs}


def compose_variable(key):
    """Resolve a variable like Compose: shell environment, compose/.env, then the default.

    A variable that is empty in the shell still hides compose/.env.
    """
    value = os.environ.get(key, compose_variables().get(key))
    if value:
        return value
    default = re.search(rf"\$\{{{key}:-([^}}]*)\}}", compose_text())
    if not default:
        raise ValueError(f"{key} is not set, and docker-compose.yml has no default for it")
    return default[1]


def switched_on(key):
    return compose_variable(key).lower() == "true"


def compose_resolver():
    """Return a function that turns a one-line YAML scalar into its final value."""
    variables = compose_variables()

    def replace(match):
        name, _, default = match[1].partition(":-")
        return os.environ.get(name, variables.get(name)) or default

    return lambda scalar: re.sub(r"\$\{([^}]*)\}", replace, strip_scalar(scalar))


def compose_anchors(header, resolve):
    anchors = {}
    for line in header.splitlines():
        _, separator, anchor = line.partition(": &")
        name, _, value = anchor.partition(" ")
        # Quoted values are the multi-line JVM options, which no check needs.
        if separator and not value.startswith('"'):
            anchors[name] = resolve(value)
    return anchors


def compose_blocks(header, resolve):
    """Return the anchored top-level mappings, such as the batching settings, by anchor name."""
    blocks, current = {}, {}
    for line in header.splitlines():
        anchored = re.match(r"[\w-]+: &([\w-]+)$", line)
        if anchored:
            current = blocks.setdefault(anchored[1], {})
        elif line[:1].strip():
            current = {}
        for indent, key, value in compose_entries(line):
            if indent == 2:
                current[key] = resolve(value)
    return blocks


def compose_entries(body):
    """Yield the indentation, key, and value of each one-line mapping entry."""
    for line in body.splitlines():
        found = re.match(r"( *)([\w-]+|<<):(?: (.*))?$", line)
        if found:
            yield len(found[1]), found[2], (found[3] or "").strip()


def add_variable(environment, key, value, anchors, blocks):
    if key == "<<":
        # A merge never replaces a key that the service sets itself.
        for name, shared in blocks[value[1:]].items():
            environment.setdefault(name, shared)
    else:
        # An alias takes the value of its anchor.
        environment[key] = anchors.get(value[1:], "") if value[:1] == "*" else value


def compose_services(text=None):
    """Read the image and environment of each service.

    This handles the one-line scalars, anchors and variables that docker-compose.yml uses. It avoids
    a YAML package, which the runner's standard-library rule excludes.
    """
    header, body = (text or compose_text()).split("\nservices:\n", 1)
    resolve = compose_resolver()
    anchors = compose_anchors(header, resolve)
    blocks = compose_blocks(header, resolve)
    services, current, section = {}, {}, ""
    for indent, key, value in compose_entries(body):
        if indent == 2:
            current = services.setdefault(key, {"image": "", "environment": {}})
        elif indent == 4:
            section = key
            if key == "image":
                current["image"] = resolve(value)
        elif indent == 6 and section == "environment":
            add_variable(current["environment"], key, resolve(value), anchors, blocks)
    return services


def parse_bytes(text):
    number, unit = re.fullmatch(r"(\d+)([KMG]?)B?", text.upper()).groups()
    return int(number) * 1024 ** " KMG".index(unit or " ")


def parse_milliseconds(text):
    number, unit = re.fullmatch(r"(\d+)(ms|s)?", text).groups()
    return int(number) * (1000 if unit == "s" else 1)


def compose_settings(service, environment, sampler_files):
    """Telemetry settings of one service; an unset value means the SDK default."""
    prefix = "QUARKUS_" if service.startswith("quarkus-") else ""

    def read(name, default, parse=int):
        value = environment.get(f"{prefix}OTEL_{name}", "")
        return parse(value) if value else default

    if service in sampler_files:
        source = (ROOT.parent / sampler_files[service]).read_text(encoding="utf-8")
        configured = re.search(r"(?m)^ +sampler: *(\S+)$", source)
        sampler = configured[1] if configured else "framework default"
    else:
        sampler = read("TRACES_SAMPLER", "framework default", str)
    settings = {
        "sampler": sampler,
        "sampler ratio": read("TRACES_SAMPLER_ARG", 1.0, float),
        "metric interval ms": read("METRIC_EXPORT_INTERVAL", 60000, parse_milliseconds),
    }
    # The SDKs send logs more often than spans by default.
    for kind, name, delay in (("span", "BSP", 5000), ("log", "BLRP", 1000)):
        settings[f"{kind} delay ms"] = read(f"{name}_SCHEDULE_DELAY", delay, parse_milliseconds)
        settings[f"{kind} queue"] = read(f"{name}_MAX_QUEUE_SIZE", 2048)
        settings[f"{kind} batch"] = read(f"{name}_MAX_EXPORT_BATCH_SIZE", 512)
    return settings


# ---------------------------------------------------------------- command line


def main(arguments):
    command, *args = arguments
    if command == "ids":
        for _ in range(int(args[0])):
            print(uuid.uuid4().hex, uuid.uuid4().hex[:16])
    elif command == "validate":
        load_contract()
    elif command == "image":
        print(compose_services()[args[0]]["image"])
    elif command == "check":
        check, service, directory, *image_id = args
        document = load_contract()
        contract = document["contract"][check]
        # Read bytes: Python would otherwise decode the runner's UTF-8 with the Windows code page.
        payload = json.loads(sys.stdin.buffer.read() or b"null")
        if check == "container":
            actual = check_container(contract, service, payload, image_id[0])
            print(compare(document, check, service, actual, expected_container(service)))
        else:
            actual = CHECKS[check](contract, Load(directory), payload)
            print(compare(document, check, service, actual))
    else:
        raise ValueError("unknown command: " + command)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", newline="\n")
    sys.stderr.reconfigure(encoding="utf-8")
    try:
        main(sys.argv[1:])
    except (ValueError, TypeError, KeyError, IndexError, AttributeError, OSError) as error:
        print(str(error) if isinstance(error, ValueError) else repr(error), file=sys.stderr)
        sys.exit(1)
