// Keeps authored agent guidance single-sourced (docs/AGENT_KIT.md#guidance-ownership).
// Deployed copies (.claude/, .agents/, .cursor/, ...) are generated from .apm/ and excluded.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

import { apmDeploymentPrefixes, renderedOutputs } from '../agent-hooks/guard-generated.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (file) => readFileSync(join(root, file), 'utf8').replaceAll('\r\n', '\n');

function markdownUnder(directory) {
  return readdirSync(join(root, directory), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => posix.join(...join(entry.parentPath, entry.name).slice(root.length).split(/[\\/]/)))
    .toSorted((a, b) => a.localeCompare(b));
}

const entryPoints = ['AGENTS.md', 'docs/AGENT_IMPLEMENTATION_MAP.md', 'docs/AGENT_KIT.md', '.github/copilot-instructions.md'];
const authored = [...entryPoints, ...markdownUnder('.apm')];
const instruction = (area) => `.apm/instructions/${area}.instructions.md`;

// Module validation commands and the instruction files that own them.
const commandOwners = new Map([
  ['npm run format:check', ['nextjs-dash']],
  ['npm run typecheck', ['nextjs-dash']],
  ['npm run test:fast', ['nextjs-dash']],
  ['mvn verify -B', ['java-services', 'orchestrator']],
  ['go test ./...', ['go-services']],
  ['go vet ./...', ['go-services']],
  ['golangci-lint run', ['go-services']],
  ['python -m compileall src', ['django-services']],
  ['ruff format --check .', ['django-services']],
  ['manage.py test', ['django-services']],
  ['npm run check --prefix scripts/quality', ['scripts']],
  ['DOCS_SITE_DIR=', ['docs-site']],
]);

test('module validation commands live only in their owning instruction file', () => {
  for (const [command, areas] of commandOwners) {
    const owners = areas.map(instruction);
    for (const owner of owners) assert.ok(read(owner).includes(command), `${owner} must state \`${command}\``);
    const copies = authored.filter((file) => !owners.includes(file) && read(file).includes(command));
    assert.deepEqual(copies, [], `\`${command}\` is owned by ${owners.join(', ')}; point there instead`);
  }
});

const passageWords = 12;

function passages(file) {
  const words = read(file).toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const result = new Set();
  for (let index = 0; index + passageWords <= words.length; index += 1) {
    result.add(words.slice(index, index + passageWords).join(' '));
  }
  return result;
}

test(`authored guidance files share no ${passageWords}-word passage`, () => {
  const byFile = new Map(authored.map((file) => [file, passages(file)]));
  const shared = [];
  for (const [index, first] of authored.entries()) {
    for (const second of authored.slice(index + 1)) {
      const common = [...byFile.get(first)].filter((passage) => byFile.get(second).has(passage));
      if (common.length > 0) shared.push(`${first} <-> ${second}: "${common[0]}"`);
    }
  }
  assert.deepEqual(shared, [], 'Keep one owner and replace the copy with a pointer');
});

// Spans that look like repository paths but name something else.
// Untracked, generated, or external locations are named on purpose and not checked.
const nonRepositoryPrefixes = ['refs/', '.venv-apm/', './.venv-apm/', 'docs/_site', 'apm_modules/', '.claude/settings.local.json'];
const pathSpan = /^\.{0,2}[\w@-][\w.@-]*(?:\/[\w.@-]+)+\/?$/;
const topLevel = new Set(readdirSync(root));

// A span is checked when it clearly names a repository path: a file extension, a trailing
// slash, or a first segment that is a top-level entry. Lint rule IDs, action names, and
// credentials such as `a/a` match none of these.
function isRepositoryPath(span) {
  if (!pathSpan.test(span) || span.includes('...')) return false;
  if (nonRepositoryPrefixes.some((prefix) => span.startsWith(prefix))) return false;
  const last = span.split('/').filter(Boolean).at(-1);
  return span.endsWith('/') || /\.[a-z]+$/i.test(last) || topLevel.has(span.split('/')[0]);
}

function frontmatterBases(text) {
  const applyTo = /^applyTo: "([^"\n]+)"$/m.exec(text)?.[1] ?? '';
  return applyTo.split(',').map((glob) => glob.trim().split('*')[0]).filter((base) => base.endsWith('/'));
}

test('every repository path named in authored guidance exists', () => {
  const missing = [];
  for (const file of authored) {
    const text = read(file);
    const bases = ['', posix.dirname(file) + '/', ...frontmatterBases(text)];
    for (const [, span] of text.matchAll(/`([^`\n]+)`/g)) {
      if (!isRepositoryPath(span)) continue;
      if (!bases.some((base) => existsSync(join(root, posix.normalize(base + span))))) missing.push(`${file}: ${span}`);
    }
  }
  assert.deepEqual(missing, []);
});

// `npm run <script>` and `npm test` resolve against their `--prefix`, otherwise against the
// package that the instruction's applyTo covers.
function npmScripts(directory) {
  const manifest = join(root, directory, 'package.json');
  return existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')).scripts ?? {} : {};
}

test('every npm script named in authored guidance exists in its package', () => {
  const missing = [];
  for (const file of authored) {
    const text = read(file);
    for (const [command, script = 'test'] of text.matchAll(/npm (?:run ([\w:-]+)|test)\b[^\n`]*/g)) {
      const prefix = /--prefix (\S+)/.exec(command)?.[1];
      const packages = prefix ? [prefix] : frontmatterBases(text);
      if (!packages.some((directory) => Object.hasOwn(npmScripts(directory), script))) missing.push(`${file}: ${command.trim()}`);
    }
  }
  assert.deepEqual(missing, []);
});

// Agents and readers paste these blocks into a shell, where `<name>` is a redirection:
// bash reads or creates a file, and PowerShell rejects the line. Use a shell variable
// set in a comment above, or a real path.
function placeholderLines(markdown) {
  const lines = [];
  for (const [, body] of markdown.matchAll(/^```(?:bash|sh|shell|powershell|pwsh|console)\n([\s\S]*?)^```/gm)) {
    // A space counts inside a placeholder only before another word character, so the
    // separate redirection in `sort <in.txt > out.txt` is not read as `<in.txt >`.
    lines.push(...body.split('\n').filter((line) => /<[A-Za-z](?:[\w./-]| (?=[\w./-]))*>/.test(line)).map((line) => line.trim()));
  }
  return lines;
}

test('the placeholder check covers every placeholder form and spares real redirections', () => {
  const block = (line) => `\`\`\`bash\n${line}\n\`\`\`\n`;
  for (const line of ['DOCS_SITE_DIR=<built site> node --test x.mjs', 'DOCS_SITE_DIR=<path/to/site> node --test x.mjs',
    'semgrep --config r/<rule-id>', 'apm install skill#<commit>', 'cat <docs/_site/index.html>']) {
    assert.deepEqual(placeholderLines(block(line)), [line], line);
  }
  for (const line of ['cmd 2>/dev/null', "cat <<'EOF'", 'sort < input.txt > output.txt', 'sort <data/input.txt > data/output.txt', 'echo "$a" >> log']) {
    assert.deepEqual(placeholderLines(block(line)), [], line);
  }
  assert.deepEqual(placeholderLines('Prose may say `<built site>`.\n'), [], 'Only fenced shell blocks are copied');
});

test('copyable shell blocks in authored guidance contain no <placeholder> tokens', () => {
  const placeholders = authored.flatMap((file) => placeholderLines(read(file)).map((line) => `${file}: ${line}`));
  assert.deepEqual(placeholders, []);
});

// Splits fenced shell blocks into whole commands: a command continues past a line that
// ends in a backslash or leaves a single-quoted string open, as a GraphQL query does.
function shellCommands(markdown) {
  const commands = [];
  for (const [, body] of markdown.matchAll(/^```(?:bash|sh|shell|powershell|pwsh|console)\n([\s\S]*?)^```/gm)) {
    let current = '';
    for (const line of body.split('\n')) {
      if (current === '' && line.trimStart().startsWith('#')) continue;
      current += `${line}\n`;
      if ((current.split("'").length - 1) % 2 === 0 && !line.endsWith('\\')) {
        if (current.trim()) commands.push(current.trim());
        current = '';
      }
    }
    if (current.trim()) commands.push(current.trim());
  }
  return commands;
}

// `gh api` returns one page unless told to paginate: 30 REST items, or the `first` count of a
// GraphQL connection. A listing that stops there misses the rest without any error.
function unpaginatedListCalls(markdown) {
  return shellCommands(markdown).filter((command) => {
    if (!/\bgh api\b/.test(command) || command.includes('--paginate')) return false;
    if (/(?:--method|-X) (?:POST|PUT|PATCH|DELETE)\b/.test(command)) return false;
    if (/\bgh api graphql\b/.test(command)) return /\b(?:first|last): /.test(command);
    const path = /\b((?:repos|orgs|users)\/[^\s"'?]+)/.exec(command)?.[1] ?? '';
    return /^[a-z][a-z-]*s$/.test(path.split('/').at(-1));
  });
}

test('the pagination check covers REST and GraphQL listings and spares single reads and writes', () => {
  const block = (command) => `\`\`\`bash\n${command}\n\`\`\`\n`;
  for (const command of [
    'gh api "repos/{owner}/{repo}/pulls/$PR/reviews" --jq \'.[]\'',
    'gh api repos/{owner}/{repo}/code-scanning/alerts',
    '$comments = gh api "repos/o/r/issues/1/comments" --jq .',
    "gh api graphql -f query='\n  query { repository(owner: \"o\", name: \"r\") {\n    pullRequests(first: 100) { nodes { id } } } }' \\\n  --jq '.data'",
  ]) {
    assert.deepEqual(unpaginatedListCalls(block(command)), [command], command);
  }
  for (const command of [
    'gh api --paginate "repos/{owner}/{repo}/issues/$PR/comments" --jq \'.[]\'',
    "gh api graphql --paginate -f query='\n  query($endCursor: String) { viewer {\n    repositories(first: 100, after: $endCursor) { nodes { id } } } }'",
    'gh api "repos/github/awesome-copilot/commits/$ref" --jq .sha',
    'gh api --method POST "repos/{owner}/{repo}/pulls/$PR/comments/$ID/replies" -f body="$BODY"',
    'gh api repos/{owner}/{repo}/actions/cache/usage',
  ]) {
    assert.deepEqual(unpaginatedListCalls(block(command)), [], command);
  }
});

test('gh api listings in authored guidance read every page', () => {
  const calls = authored.flatMap((file) => unpaginatedListCalls(read(file)).map((command) => `${file}: ${command.split('\n')[0]}`));
  assert.deepEqual(calls, [], 'Add --paginate; a GraphQL query also needs $endCursor and pageInfo');
});

// A local scan that differs from CI passes on the laptop and fails in CI. Each expectation is
// read from the workflow, so changing a scan there fails here until the guidance follows.
const workflowSteps = (file) => Object.values(parseYaml(read(file)).jobs).flatMap((job) => job.steps ?? []);

test('local scanner commands in the guidance scan what CI scans', () => {
  const checkovJob = Object.values(parseYaml(read('.github/workflows/checkov.yml')).jobs)
    .find((job) => job.steps?.some((step) => step.uses === './.github/actions/checkov'));
  const scan = checkovJob.steps.find((step) => step.uses === './.github/actions/checkov');
  const local = read(instruction('containers')).split('\n').find((line) => line.startsWith('docker run') && line.includes('obbench-checkov'));
  assert.ok(local, `${instruction('containers')} must give the local Checkov command`);
  for (const [name, value] of Object.entries(scan.env ?? {})) assert.ok(local.includes(`-e ${name}=${value}`), `The local Checkov command must set ${name}=${value}, as CI does`);
  assert.ok(checkovJob.strategy.matrix.include.length > 0);
  for (const { framework, directory } of checkovJob.strategy.matrix.include) {
    const target = `--directory ${directory === '.' ? '/src' : `/src/${directory}`} --framework ${framework}`;
    assert.ok(authored.some((file) => read(file).includes(target)), `No guidance runs Checkov with ${target}`);
  }

  const zizmor = workflowSteps('.github/workflows/workflow_quality.yml').filter((step) => step.run?.startsWith('zizmor '));
  assert.ok(zizmor.length > 0);
  for (const step of zizmor) assert.ok(read(instruction('workflows')).includes(step.run.trim()), `${instruction('workflows')} must run \`${step.run.trim()}\``);

  // The line that runs the built scanner, not the one that builds it with `-o`.
  const scannerRuns = workflowSteps('.github/workflows/go_quality.yml')
    .map((step) => /^\s*"[^"\n]*\/govulncheck" (\S.*)$/m.exec(step.run ?? '')?.[1].trim())
    .filter(Boolean);
  assert.ok(scannerRuns.length > 0);
  for (const patterns of scannerRuns) {
    assert.ok(read(instruction('go-services')).includes(`/tmp/govulncheck ${patterns}`), `${instruction('go-services')} must run govulncheck with ${patterns}`);
  }
});

// CodeRabbit reviews sources, not generated copies. Its exclusions must track the set the
// generated-file hook protects: a missing entry spends review on copies, and an extra one
// hides hand-written files from review.
const byPath = (a, b) => a.localeCompare(b);

test('CodeRabbit excludes exactly the generated files', () => {
  const filters = parseYaml(read('.coderabbit.yaml')).reviews.path_filters;
  const inclusions = filters.filter((filter) => !filter.startsWith('!'));
  assert.deepEqual(inclusions, [], 'An inclusion pattern would narrow every review to the listed paths');
  const expected = [...renderedOutputs().keys(), 'apm.lock.yaml', ...apmDeploymentPrefixes.map((prefix) => `${prefix}**`)];
  assert.deepEqual(filters.map((filter) => filter.slice(1)).toSorted(byPath), expected.toSorted(byPath));
});

// The filters keep the deployed rule copies out of CodeRabbit's checkout, so it reads the
// .apm/ sources. A string entry scopes a guideline to its own directory, so each source
// needs an object entry that applies it where its front matter does.
test('CodeRabbit applies each .apm/ instruction to the paths its applyTo names', () => {
  const sources = readdirSync(join(root, '.apm/instructions'))
    .filter((name) => name.endsWith('.instructions.md'))
    .map((name) => `.apm/instructions/${name}`);
  assert.ok(sources.length > 0);
  const expected = sources.map((file) => {
    const applyTo = /^applyTo: "([^"\n]+)"$/m.exec(read(file))?.[1];
    assert.ok(applyTo, `${file} declares no applyTo`);
    return { files: file, applyTo };
  });
  const entries = parseYaml(read('.coderabbit.yaml')).knowledge_base.code_guidelines.filePatterns;
  const mapped = entries.filter((entry) => typeof entry !== 'string' && entry.files.startsWith('.apm/'));
  assert.deepEqual(mapped.toSorted((a, b) => byPath(a.files, b.files)), expected.toSorted((a, b) => byPath(a.files, b.files)));
  const unscoped = entries.filter((entry) => typeof entry === 'string' && entry.startsWith('.apm/'));
  assert.deepEqual(unscoped, [], 'A string entry applies a guideline only inside its own directory');
});

test('the Copilot entry point stays within its review budget', () => {
  const copilot = read('.github/copilot-instructions.md');
  assert.ok(copilot.length <= 4000, `.github/copilot-instructions.md is ${copilot.length} characters`);
  for (const command of commandOwners.keys()) assert.ok(!copilot.includes(command), command);
});
