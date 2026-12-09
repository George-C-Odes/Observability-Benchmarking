import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// The six JVM services fetch the OpenTelemetry agent and the Pyroscope extension
// in an otel_deps stage built FROM scratch with `ADD --checksum`. BuildKit then
// enforces integrity itself: it fails the build when the bytes differ from the
// pin, validates the pin's format before any request, and keys its cache by the
// digest, so a changed pin never reuses an earlier download. This test pins the
// stage to that shape, so a regression to an unverified or shell-based download
// fails here rather than in review.

const frameworks = ['vertx', 'spring', 'spark', 'javalin', 'dropwizard', 'pekko'];
const read = (framework) => readFileSync(new URL(`../../services/java/${framework}/jvm/Dockerfile`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

const expectedAdds = [
  'ADD --checksum=sha256:${OTEL_PYROSCOPE_SHA256} https://github.com/grafana/otel-profiling-java/releases/download/v${OTEL_PYROSCOPE_VERSION}/${OTEL_PYROSCOPE_ASSET} /out/pyroscope-otel-extension.jar',
  'ADD --checksum=sha256:${OTEL_JAVA_AGENT_SHA256} https://${OTEL_JAVA_AGENT_URL#https://} /out/opentelemetry-javaagent.jar',
];
const expectedCopies = ['pyroscope-otel-extension.jar', 'opentelemetry-javaagent.jar'].map((name) =>
  `COPY --from=otel_deps --chown=\${RUNTIME_USER}:\${RUNTIME_GROUP} --chmod=0640 /out/${name} /work/${name}`);

// Instructions of the stage named `name`, comments and blank lines removed,
// with runs of whitespace collapsed.
function stageInstructions(source, name) {
  const instructions = [];
  let inside = false;
  // Join continuation lines so each RUN counts as one instruction.
  for (const line of source.replaceAll('\\\n', ' ').split('\n')) {
    const text = line.trim().replaceAll(/\s+/g, ' ');
    if (/^FROM /i.test(text)) {
      inside = text.toLowerCase().endsWith(` as ${name.toLowerCase()}`);
      if (inside) instructions.push(text);
    } else if (inside && text && !text.startsWith('#')) {
      instructions.push(text);
    }
  }
  return instructions;
}

function argDefaults(instructions) {
  return new Map(instructions.flatMap((instruction) => {
    const arg = /^ARG ([A-Z0-9_]+)=(.*)$/.exec(instruction);
    return arg ? [[arg[1], arg[2].replace(/^"(.*)"$/, '$1')]] : [];
  }));
}

function agentStageViolations(source) {
  const violations = [];
  const stage = stageInstructions(source, 'otel_deps');
  if (stage[0] !== 'FROM scratch AS otel_deps') violations.push(`stage base: ${stage[0] ?? 'missing'}`);
  const body = stage.slice(1);
  for (const instruction of body) {
    if (!/^(?:ARG|ADD) /.test(instruction)) violations.push(`unexpected instruction: ${instruction}`);
  }
  const adds = body.filter((instruction) => instruction.startsWith('ADD '));
  if (JSON.stringify(adds) !== JSON.stringify(expectedAdds)) violations.push(`downloads: ${JSON.stringify(adds)}`);
  const args = argDefaults(body);
  for (const key of ['OTEL_PYROSCOPE_SHA256', 'OTEL_JAVA_AGENT_SHA256']) {
    if (!/^[a-f0-9]{64}$/.test(args.get(key) ?? '')) violations.push(`${key} is not a lowercase SHA-256 pin`);
  }
  if (!(args.get('OTEL_JAVA_AGENT_URL') ?? '').startsWith('https://')) violations.push('OTEL_JAVA_AGENT_URL default is not https');
  const runner = stageInstructions(source, 'runner');
  for (const copy of expectedCopies) {
    if (!runner.includes(copy)) violations.push(`runner does not copy: ${copy}`);
  }
  return violations;
}

const sources = new Map(frameworks.map((framework) => [framework, read(framework)]));

for (const framework of frameworks) {
  test(`${framework}: agents come from a scratch stage of checksum-pinned ADDs`, () => {
    assert.deepEqual(agentStageViolations(sources.get(framework)), []);
  });
}

test('all six services use the same reviewed agent stage and pins', () => {
  const [first, ...rest] = frameworks.map((framework) => stageInstructions(sources.get(framework), 'otel_deps'));
  for (const stage of rest) assert.deepEqual(stage, first);
});

test('the agent stage check rejects every regression to an unverified or shell download', () => {
  const source = sources.get('vertx');
  const replace = (from, to) => {
    assert.ok(source.includes(from), from);
    return source.replace(from, to);
  };
  const pyroscopeSha = /^ARG OTEL_PYROSCOPE_SHA256=.*$/m.exec(source)[0];
  for (const [label, mutated] of [
    ['shell base', replace('FROM scratch AS otel_deps', 'FROM alpine:3.25.0 AS otel_deps')],
    ['package install', replace('FROM scratch AS otel_deps\n', 'FROM scratch AS otel_deps\nRUN apk add --no-cache curl\n')],
    ['missing checksum', replace('ADD --checksum=sha256:${OTEL_JAVA_AGENT_SHA256} ', 'ADD ')],
    ['swapped checksum', replace('ADD --checksum=sha256:${OTEL_PYROSCOPE_SHA256} ', 'ADD --checksum=sha256:${OTEL_JAVA_AGENT_SHA256} ')],
    ['changed output', replace('/out/opentelemetry-javaagent.jar\n', '/out/agent.jar\n')],
    ['unpinned digest', replace(pyroscopeSha, 'ARG OTEL_PYROSCOPE_SHA256=')],
    ['short digest', replace(pyroscopeSha, pyroscopeSha.slice(0, -1))],
    ['uppercase digest', replace(pyroscopeSha, pyroscopeSha.toUpperCase())],
    ['http agent URL', replace('ARG OTEL_JAVA_AGENT_URL="https://', 'ARG OTEL_JAVA_AGENT_URL="http://')],
    ['dropped copy', replace('/out/pyroscope-otel-extension.jar /work/', '/out/pyroscope-otel-extension.jar /tmp/')],
    ['widened mode', replace('--chmod=0640 /out/opentelemetry-javaagent.jar', '--chmod=0777 /out/opentelemetry-javaagent.jar')],
  ]) assert.notDeepEqual(agentStageViolations(mutated), [], label);
});
