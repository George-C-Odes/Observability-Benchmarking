import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { parse as parseYaml } from 'yaml';
import { modules } from '../coverage/java-modules.mjs';
import { catalog, collectionPlan } from '../pages/github-reports.mjs';
import { collectImages } from '../scanners/trivy-images.mjs';
import { assertInOrder, temporaryDirectory } from '../test-helpers.mjs';
import { syncRoutes } from '../versions/renovate-framework-sync.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const workflow = (name) => readFileSync(join(root, '.github/workflows', `${name}.yml`), 'utf8').replaceAll('\r\n', '\n');

test('external actions are SHA-pinned and checkouts share one revision without persisted credentials', () => {
  const checkoutRevisions = new Map();
  function inspect(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) inspect(path);
      else if (/\.ya?ml$/.test(entry.name)) {
        const source = readFileSync(path, 'utf8');
        for (const [, ref, comment] of source.matchAll(/^\s*(?:-\s*)?uses:\s*([^\s#]+)([^\r\n]*)/gm)) {
          if (!ref.startsWith('./')) assert.match(ref, /^[^@]+@[a-f0-9]{40}$/, `${path}: ${ref}`);
          if (ref.startsWith('actions/checkout@')) {
            // Compare the version token while retaining local review comments,
            // such as Pages' scoped NOSONAR explanations after the semicolon.
            const version = /^\s+#\s+(v\d+\.\d+\.\d+)(?=[;\s]|$)/.exec(comment)?.[1];
            assert.ok(version, `${path}: checkout needs a # vX.Y.Z version comment`);
            const revision = `${ref} # ${version}`;
            const paths = checkoutRevisions.get(revision) ?? [];
            paths.push(path);
            checkoutRevisions.set(revision, paths);
          }
        }
        const checkoutCount = (source.match(/uses: actions\/checkout@/g) || []).length;
        assert.equal((source.match(/persist-credentials: false/g) || []).length, checkoutCount, path);
      }
    }
  }
  inspect(join(root, '.github'));
  assert.equal(checkoutRevisions.size, 1,
    `All checkout references must share one SHA and version comment. Found: ${JSON.stringify([...checkoutRevisions])}`);
});

test('Checkov scans source configuration without secrets and preserves failure evidence', () => {
  const source = workflow('checkov');
  assert.match(source, /framework: \[github_actions, dockerfile]/);
  assert.match(source, /framework: github_actions\n +directory: \.github\/workflows/);
  assert.match(source, /framework: dockerfile\n +directory: \./);
  // The scanner's UID comes from its Dockerfile and gains access to the report
  // directory alone; never world-writable modes or ownership changes.
  const prepare = source.split('      - name: Prepare Checkov report directory\n')[1].split('      - name: Checkov GitHub Action\n')[0];
  assert.match(prepare, /^ +id: prepare\n/m);
  assert.ok(prepare.includes("sed -nE 's/^USER ([0-9]+):[0-9]+$/\\1/p' .github/actions/checkov/Dockerfile"));
  assertInOrder(prepare, ['mkdir -m 0755 checkov-results\n', 'setfacl -m "u:${scanner_uid}:rwx" checkov-results\n'], 'Checkov results directory');
  assert.doesNotMatch(prepare, /chmod|0777|a\+w|o\+w|chown|sudo|setfacl -R/);
  for (const event of ['pull_request', 'merge_group', 'push', 'workflow_dispatch', 'schedule']) {
    assert.match(source, new RegExp(`^ {2}${event}:`, 'm'));
  }
  assert.match(source, /fail-fast: false/);
  assert.match(source, /uses: \.\/\.github\/actions\/checkov/);
  const scan = source.split('      - name: Checkov GitHub Action\n')[1].split('      - name: Retain Checkov report\n')[0];
  assert.match(scan, /env:\n +CKV_IGNORE_HIDDEN_DIRECTORIES: 'false'/);
  const action = readFileSync(join(root, '.github/actions/checkov/action.yml'), 'utf8');
  assert.match(action, /image: Dockerfile/);
  const dockerfile = readFileSync(join(root, '.github/actions/checkov/Dockerfile'), 'utf8');
  assert.match(dockerfile, /^FROM bridgecrew\/checkov:\d+\.\d+\.\d+@sha256:[a-f0-9]{64}$/m);
  assert.match(dockerfile, /^USER 65532:65532$/m);
  assert.match(dockerfile, /^ENTRYPOINT \["\/usr\/bin\/env", "HOME=\/tmp", "\/usr\/local\/bin\/checkov"]$/m);
  assert.match(action, /- --download-external-modules\r?\n +- +'false'/);
  assert.doesNotMatch(action, /GITHUB_ENV|GITHUB_OUTPUT|set-output|--soft-fail|--skip-check|--baseline/);
  assert.doesNotMatch(source, /continue-on-error:|secrets\.|pull_request_target:|skip_check:|baseline:/);
  const retention = source.split('      - name: Retain Checkov report\n')[1].split('      - name: Upload Checkov')[0];
  assert.match(retention, /if: always\(\) && !cancelled\(\) && steps\.prepare\.outcome == 'success'\n/);
  assert.match(retention, /if-no-files-found: error/);
  const upload = source.split('      - name: Upload Checkov to Code Scanning\n')[1];
  assert.match(upload, /always\(\) && !cancelled\(\) && steps\.prepare\.outcome == 'success' &&/);
  assert.match(upload, /github\.actor != 'dependabot\[bot]'/);
  assert.match(upload, /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
  assert.match(upload, /sarif_file: checkov-results\/results_sarif\.sarif/);
  assert.match(upload, /category: checkov-\$\{\{ matrix\.framework }}/);
  const config = readFileSync(join(root, '.github/checkov.yml'), 'utf8');
  assert.match(config, /output-file-path: checkov-results/);
  assert.match(config, /skip-download: true/);
  assert.doesNotMatch(config, /^ *(?:soft-fail|baseline|check):/m);
});

test('Semgrep runs a pinned non-root scanner, scopes its token and fails closed', () => {
  const source = workflow('semgrep');
  for (const event of ['pull_request', 'merge_group', 'push', 'workflow_dispatch', 'schedule']) {
    assert.match(source, new RegExp(`^ {2}${event}:`, 'm'));
  }
  assert.match(source, /^permissions: \{}$/m);
  assert.doesNotMatch(source, /continue-on-error:|pull_request_target:|workflow_run:|zizmor: ignore/);
  // The job-level flag exposes only whether the secret exists; the token
  // itself reaches the scanner step alone.
  assert.equal((source.match(/secrets\.SEMGREP_APP_TOKEN/g) || []).length, 2);
  assert.match(source, /SEMGREP_ENABLED: \$\{\{ secrets\.SEMGREP_APP_TOKEN != '' }}/);
  const scan = source.split('      - name: Semgrep scan\n')[1].split('      - name: Retain Semgrep report\n')[0];
  assert.match(scan, /uses: \.\/\.github\/actions\/semgrep\n/);
  assert.match(scan, /env:\n +SEMGREP_APP_TOKEN: \$\{\{ secrets\.SEMGREP_APP_TOKEN }}\n/);
  assert.match(source, /fetch-depth: 0/);
  // semgrep ci would otherwise switch a PR merge checkout to the head itself.
  assert.match(source, /ref: \$\{\{ github\.event\.pull_request\.head\.sha \|\| github\.sha }}\n +fetch-depth: 0\n/);
  // The non-root scanner fetches into .git and resets tracked files in place
  // for PR baselines. Grant only its UID through ACLs read from the Dockerfile;
  // never world-writable modes or ownership changes.
  const prepare = source.split('      - name: Prepare Semgrep workspace\n')[1].split('      - name: Semgrep scan\n')[0];
  assert.ok(prepare.includes("sed -nE 's/^USER ([0-9]+):[0-9]+$/\\1/p' .github/actions/semgrep/Dockerfile"));
  assert.match(prepare, /^ +id: prepare\n/m);
  assertInOrder(prepare, ['mkdir -m 0755 semgrep-results\n', 'setfacl'], 'Semgrep workspace');
  assert.match(prepare, /setfacl -R -m "u:\$\{scanner_uid}:rwX" \.\n/);
  assert.doesNotMatch(prepare, /chmod|0777|a\+w|o\+w|chown|sudo/);
  const action = readFileSync(join(root, '.github/actions/semgrep/action.yml'), 'utf8');
  assert.match(action, /image: Dockerfile/);
  assert.match(action, /- ci\r?\n/);
  assert.match(action, /- --no-suppress-errors\r?\n/);
  assert.doesNotMatch(action, /GITHUB_ENV|GITHUB_OUTPUT|--dry-run|--baseline-commit|\|\| true/);
  const excluded = [...action.matchAll(/^ +- --exclude-rule=(\S+)\r?$/gm)].map((match) => match[1]);
  assert.deepEqual(excluded, [
    'package_managers.renovate.renovate-missing-minimum-release-age.renovate-missing-minimum-release-age',
    'package_managers.npm.npm-missing-minimum-release-age.npm-missing-minimum-release-age',
  ]);
  const dockerfile = readFileSync(join(root, '.github/actions/semgrep/Dockerfile'), 'utf8');
  assert.match(dockerfile, /^FROM semgrep\/semgrep:\d+\.\d+\.\d+-nonroot@sha256:[a-f0-9]{64}$/m);
  assert.match(dockerfile, /^USER [1-9]\d*:[1-9]\d*$/m);
  assert.match(dockerfile, /"GIT_CONFIG_KEY_0=safe\.directory", "GIT_CONFIG_VALUE_0=\/github\/workspace", "semgrep"]$/m);
  const retention = source.split('      - name: Retain Semgrep report\n')[1].split('      - name: Upload Semgrep')[0];
  assert.match(retention, /if: always\(\) && !cancelled\(\) && env\.SEMGREP_ENABLED == 'true' && steps\.prepare\.outcome == 'success'\n/);
  assert.match(retention, /if-no-files-found: error/);
  const upload = source.split('      - name: Upload Semgrep to Code Scanning\n')[1].split('      - name: Enforce Semgrep findings gate\n')[0];
  assert.match(upload, /always\(\) && !cancelled\(\) &&\n +env\.SEMGREP_ENABLED == 'true' && steps\.prepare\.outcome == 'success' &&/);
  assert.match(upload, /sarif_file: semgrep-results\/semgrep\.sarif/);
  assert.match(upload, /category: semgrep\n/);
  // Every unsuppressed finding fails the job after evidence is retained and
  // uploaded, and the gate receives the scan outcome so failures stay failures.
  const gate = source.split('      - name: Enforce Semgrep findings gate\n')[1];
  assert.match(gate, /if: always\(\) && !cancelled\(\) && env\.SEMGREP_ENABLED == 'true'\n/);
  assert.match(gate, /SCAN_OUTCOME: \$\{\{ steps\.scan\.outcome }}\n/);
  assert.match(gate, /run: node scripts\/scanners\/semgrep-report\.mjs\n$/);
  assert.match(scan, /id: scan\n/);
});

test('Hadolint lints every tracked Dockerfile with a pinned non-root linter and fails closed', () => {
  const source = workflow('hadolint');
  for (const event of ['pull_request', 'merge_group', 'push', 'workflow_dispatch']) {
    assert.match(source, new RegExp(`^ {2}${event}:`, 'm'));
  }
  // Unfiltered, so a Dockerfile anywhere in the repository is linted on change.
  assert.doesNotMatch(source, /^ +paths(?:-ignore)?:/m);
  assert.match(source, /^permissions: \{}$/m);
  assert.match(source, /permissions:\n +contents: read #[^\n]*\n +security-events: write #/);
  assert.doesNotMatch(source, /continue-on-error:|secrets\.|pull_request_target:|workflow_run:|zizmor: ignore|--no-fail|failure-threshold/);
  // The linter's UID comes from its Dockerfile and gains access to the report
  // directory alone; never world-writable modes or ownership changes.
  const prepare = source.split('      - name: Prepare Hadolint inputs\n')[1].split('      - name: Hadolint\n')[0];
  assert.ok(prepare.includes("sed -nE 's/^USER ([0-9]+):[0-9]+$/\\1/p' .github/actions/hadolint/Dockerfile"));
  assert.match(prepare, /^ +id: prepare\n/m);
  assertInOrder(prepare, ['mkdir -m 0755 hadolint-results\n', 'setfacl -m "u:${linter_uid}:rwx" hadolint-results\n',
    "git ls-files -z -- ':(glob)**/Dockerfile' ':(glob)**/Dockerfile.*' ':(glob)**/*.Dockerfile' > hadolint-results/dockerfiles.list\n",
    'if (( count == 0 )); then'], 'Hadolint inputs');
  assert.doesNotMatch(prepare, /chmod|0777|a\+w|o\+w|chown|sudo|setfacl -R/);
  const scan = source.split('      - name: Hadolint\n')[1].split('      - name: Retain Hadolint report\n')[0];
  assert.match(scan, /uses: \.\/\.github\/actions\/hadolint\n/);
  assert.match(scan, /config: \.hadolint\.yaml\n +dockerfiles: hadolint-results\/dockerfiles\.list\n +sarif-output: hadolint-results\/hadolint\.sarif\n/);
  assert.doesNotMatch(scan, /^ +if:/m);

  const action = readFileSync(join(root, '.github/actions/hadolint/action.yml'), 'utf8').replaceAll('\r\n', '\n');
  assert.match(action, /image: Dockerfile\n +args:\n +- \$\{\{ inputs\.config }}\n +- \$\{\{ inputs\.dockerfiles }}\n +- \$\{\{ inputs\.sarif-output }}\n$/);
  assert.doesNotMatch(action, /GITHUB_ENV|GITHUB_OUTPUT|entrypoint:|--no-fail|--ignore|failure-threshold/);
  const dockerfile = readFileSync(join(root, '.github/actions/hadolint/Dockerfile'), 'utf8').replaceAll('\r\n', '\n');
  assert.match(dockerfile, /^FROM hadolint\/hadolint:v\d+\.\d+\.\d+-debian@sha256:[a-f0-9]{64}$/m);
  assert.match(dockerfile, /^USER [1-9]\d*:[1-9]\d*$/m);
  assert.match(dockerfile, /^ENTRYPOINT \["\/usr\/bin\/env", "HOME=\/tmp", "\/bin\/bash", "\/usr\/local\/lib\/hadolint-action\/lint\.sh"]$/m);
  const lint = readFileSync(join(root, '.github/actions/hadolint/lint.sh'), 'utf8');
  assert.match(lint, /^set -euo pipefail$/m);
  // Only the readable log run may ignore findings; the SARIF run decides the result.
  const runs = lint.match(/^hadolint --config[^\r\n]*/gm) ?? [];
  assert.deepEqual(runs, [
    'hadolint --config "$config" --format sarif --output "$sarif" -- "${dockerfiles[@]}" || status=$?',
    'hadolint --config "$config" --no-color --no-fail -- "${dockerfiles[@]}" || log_status=$?',
  ]);
  assertInOrder(lint, [runs[0], 'if [[ ! -s $sarif ]]; then', runs[1], 'exit "$status"'], 'Hadolint runs');
  assert.ok(readFileSync(join(root, '.hadolint.yaml'), 'utf8').includes('.github/workflows/hadolint.yml'));

  const retention = source.split('      - name: Retain Hadolint report\n')[1].split('      - name: Upload Hadolint')[0];
  assert.match(retention, /if: always\(\) && !cancelled\(\) && steps\.prepare\.outcome == 'success'\n/);
  assert.match(retention, /name: hadolint-results\n +path: hadolint-results\/\n +if-no-files-found: error\n/);
  const upload = source.split('      - name: Upload Hadolint to Code Scanning\n')[1];
  assert.match(upload, /always\(\) && !cancelled\(\) && steps\.prepare\.outcome == 'success' &&/);
  assert.match(upload, /github\.actor != 'dependabot\[bot]'/);
  assert.match(upload, /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
  assert.match(upload, /hashFiles\('hadolint-results\/hadolint\.sarif'\) != ''/);
  assert.match(upload, /sarif_file: hadolint-results\/hadolint\.sarif\n +category: hadolint\n$/);

  // The documented local run lints the workflow's file list with the action's
  // image and configuration, and needs no write access to the host checkout:
  // the image's fixed UID cannot write a bind mount on native Linux Docker.
  const pathspec = /git ls-files -z -- ((?:'[^'\n]+' ?)+)/.exec(prepare)?.[1].trim();
  assert.ok(pathspec, 'Hadolint workflow pathspec');
  const docs = readFileSync(join(root, 'docs/SECURITY.template.md'), 'utf8').replaceAll('\r\n', '\n');
  const local = docs.split('### Hadolint Dockerfile Linting\n')[1]?.split('\n### ')[0].split('```bash\n')[1]?.split('\n```')[0];
  assert.ok(local, 'docs/SECURITY.template.md: local Hadolint commands');
  assert.ok(local.includes(`git ls-files -z -- ${pathspec} \\\n`), 'Local run must lint the workflow file list');
  assert.match(local, /^docker build -t obbench-hadolint \.github\/actions\/hadolint\n/);
  assert.match(local, / -v "\$PWD:\/github\/workspace:ro" /);
  // No network: the read-only checkout (including .git/config) can reach only the terminal.
  assert.match(local, /docker run --rm --network none /);
  assert.match(local, /--entrypoint hadolint obbench-hadolint --config \.hadolint\.yaml --$/);
  assert.doesNotMatch(local, /mkdir|setfacl|chmod|chown|--user|--output|hadolint-results/);

  // The entrypoint runs in CI's shellcheck pass and its own behavior suite.
  const quality = workflow('workflow_quality');
  assert.match(quality, /run: shellcheck [^\n]*\.github\/actions\/hadolint\/lint\.sh/);
  assert.match(quality, /node --test [^\n]*scripts\/ci\/hadolint-action\.test\.mjs/);
});

test('Trivy scans pinned images without secrets and uploads only complete scans of main', () => {
  const source = workflow('trivy');
  const { on: triggers, permissions, jobs } = parseYaml(source);
  assert.deepEqual(Object.keys(triggers).toSorted((a, b) => a.localeCompare(b)), ['merge_group', 'pull_request', 'push', 'schedule', 'workflow_dispatch']);
  assert.deepEqual(permissions, {});
  assert.doesNotMatch(source, /continue-on-error:|secrets\.|pull_request_target:|workflow_run:|zizmor: ignore|\|\| true/);
  // Every file the image list is derived from starts a scan when it changes.
  for (const { file } of collectImages(root)) {
    assert.ok(triggers.pull_request.paths.some((pattern) => posix.matchesGlob(file, pattern)), `${file} does not trigger the Trivy workflow`);
  }
  // Third-party image content is parsed only where the token cannot write.
  assert.deepEqual(jobs.scan.permissions, { contents: 'read' });
  const steps = jobs.scan.steps.slice(2);
  assert.deepEqual(steps.map((step) => step.uses ?? step.name),
    ['Prepare Trivy inputs', './.github/actions/trivy', 'Report findings', './.github/actions/upload-artifact']);
  const [prepare, scan, report, retain] = steps;
  assert.ok(prepare.run.includes("sed -nE 's/^USER ([0-9]+):[0-9]+$/\\1/p' .github/actions/trivy/Dockerfile"));
  assertInOrder(prepare.run, ['mkdir -m 0755 trivy-results\n', 'setfacl -m "u:${scanner_uid}:rwx" trivy-results\n', 'node scripts/scanners/trivy-images.mjs list'], 'Trivy inputs');
  assert.doesNotMatch(prepare.run, /chmod|0777|a\+w|o\+w|chown|sudo|setfacl -R/);
  assert.equal(scan.if, undefined);
  // The step limit must expire first: a job timeout cancels the report and artifact steps.
  assert.ok(scan['timeout-minutes'] <= jobs.scan['timeout-minutes'] - 5, 'The Trivy step needs its own, shorter timeout');
  // Two stalled images in one lane, each retried after 15 seconds, still fit the step.
  const [, attempt] = /--timeout (\d+)m /.exec(readFileSync(join(root, '.github/actions/trivy/scan.sh'), 'utf8')) ?? [];
  assert.ok(2 * (2 * Number(attempt) + 0.25) < scan['timeout-minutes'], 'The per-image timeout exceeds the step budget');
  assert.equal(report.run, 'node scripts/scanners/trivy-images.mjs report');
  for (const step of [report, retain]) assert.equal(step.if, "always() && !cancelled() && steps.prepare.outcome == 'success'");
  assert.deepEqual(retain.with, { name: 'trivy-results', path: 'trivy-results/', 'if-no-files-found': 'error', 'retention-days': 14 });
  // No status function in the condition, so a failed or incomplete scan skips the upload.
  assert.equal(jobs.upload.needs, 'scan');
  assert.equal(jobs.upload.if, "github.ref == 'refs/heads/main'");
  assert.deepEqual(jobs.upload.permissions, { contents: 'read', 'security-events': 'write' });
  assert.deepEqual(jobs.upload.steps.at(-1).with, { phase: 'upload-sarif', sarif_file: '${{ runner.temp }}/trivy-results/trivy.sarif', category: 'trivy-images' });

  const dockerfile = readFileSync(join(root, '.github/actions/trivy/Dockerfile'), 'utf8').replaceAll('\r\n', '\n');
  assert.match(dockerfile, /^FROM aquasec\/trivy:\d+\.\d+\.\d+@sha256:[a-f0-9]{64}$/m);
  assert.match(dockerfile, /^USER [1-9]\d*:[1-9]\d*$/m);
  assert.match(dockerfile, /^ENTRYPOINT \["\/usr\/bin\/env", "HOME=\/tmp", "\/bin\/sh", "\/usr\/local\/lib\/trivy-action\/scan\.sh"]$/m);
  // The compose reader is line-based; a real parser must find the same images.
  const stack = Object.values(parseYaml(readFileSync(join(root, 'compose/obs.yml'), 'utf8')).services).map(({ image }) => image);
  assert.deepEqual(collectImages(root).filter(({ file }) => file === 'compose/obs.yml').map(({ image }) => image), [...new Set(stack)]);
  // Malicious releases were withdrawn within a day, so updates must age.
  const renovate = JSON.parse(readFileSync(join(root, 'renovate.json'), 'utf8'));
  const age = renovate.packageRules.find((rule) => rule.matchPackageNames?.includes('aquasec/trivy'));
  assert.deepEqual([age?.minimumReleaseAge, age?.minimumReleaseAgeBehaviour], ['3 days', 'timestamp-required']);

  const quality = workflow('workflow_quality');
  assert.match(quality, /run: shellcheck [^\n]*\.github\/actions\/trivy\/scan\.sh/);
  assert.match(quality, /node --test [^\n]*scripts\/scanners\/trivy-images\.test\.mjs/);
});

test('workflows create checkout directories only with mkdir, never through an existing path', () => {
  // install -d and mkdir -p accept an existing path, so a committed symlink
  // could redirect a report directory outside the workspace. Only the runner's
  // own temporary directory may be created that way.
  for (const file of readdirSync(join(root, '.github/workflows'))) {
    const source = workflow(basename(file, '.yml'));
    for (const [command] of source.matchAll(/\b(?:install -d|mkdir -p)\b[^\n]*/g)) {
      assert.match(command, /^(?:install -d|mkdir -p)(?: -m \d+)? "\$RUNNER_TEMP\//, `${file}: ${command}`);
    }
  }
});

test('PR workflows cancel stale work and support merge queues', () => {
  for (const file of readdirSync(join(root, '.github/workflows'))) {
    const source = workflow(basename(file, '.yml'));
    if (!/^ {2}pull_request:/m.test(source)) continue;
    // On-demand label triggers validate nothing, so merge queues need no run.
    const labelOnly = /^ {2}pull_request:\n {4}types: \[labeled]\n/m.test(source);
    if (!labelOnly) assert.match(source, /^ {2}merge_group:/m, file);
    assert.match(source, /cancel-in-progress: \$\{\{ github.event_name == 'pull_request' }}/, file);
  }
});

// Scanners that run as a command or an external action. Actions in this
// repository that run a container are recognized by their action.yml instead.
const scannerCommands = [/\bsnyk-scan\.mjs\b/, /\brun-qodana-python\.py --results-dir\b/, /\bpmd check\b/, /\/govulncheck" /];
const scannerActions = [/^JetBrains\/qodana-action@/, /^SonarSource\/sonarqube-scan-action@/];

function runsContainer(uses) {
  if (!uses.startsWith('./.github/actions/')) return false;
  return parseYaml(readFileSync(join(root, uses, 'action.yml'), 'utf8')).runs.using === 'docker';
}

function isScannerStep({ uses = '', run = '', with: inputs = {} }) {
  return runsContainer(uses) || scannerActions.some((action) => action.test(uses)) || scannerCommands.some((command) => command.test(run))
    || (uses === './.github/actions/codeql-action' && inputs.phase === 'analyze');
}

// A job that reaches its timeout is cancelled, which skips the steps that keep
// the report and logs. A step that reaches its own only fails. A step's limit
// starts with the step, so the limits of all steps up to the last scanner count.
// The five minutes left are for the steps without a limit and for the uploads.
function scannerTimeoutViolations(jobs) {
  const violations = [];
  for (const [name, job] of Object.entries(jobs)) {
    const steps = job.steps ?? [];
    const scanners = steps.filter(isScannerStep);
    const uploads = steps.some((step) => step.with?.phase === 'upload-sarif');
    const downloads = steps.some((step) => /\/download-artifact(?:@|$)/.test(step.uses ?? ''));
    if (uploads && !downloads && scanners.length === 0) violations.push(`${name}: uploads a report, but no scanner step is recognized; add it to scannerCommands or scannerActions`);
    for (const step of scanners) {
      if (!Number.isInteger(step['timeout-minutes'])) violations.push(`${name}: ${step.name} needs its own timeout-minutes`);
    }
    const total = steps.slice(0, steps.findLastIndex(isScannerStep) + 1).reduce((sum, step) => sum + (Number(step['timeout-minutes']) || 0), 0);
    if (scanners.length > 0 && !(total + 5 <= job['timeout-minutes'])) violations.push(`${name}: the step limits up to the last scanner (${total} minutes) must end 5 minutes before the job's`);
  }
  return violations;
}

test('every scanner step times out before its job, so its report and logs are kept', () => {
  const steps = [];
  for (const file of readdirSync(join(root, '.github/workflows'))) {
    const { jobs } = parseYaml(workflow(basename(file, '.yml')));
    assert.deepEqual(scannerTimeoutViolations(jobs), [], file);
    steps.push(...Object.values(jobs).flatMap((job) => job.steps ?? []));
  }
  // A pattern that matches nothing no longer protects its scanner.
  for (const pattern of scannerCommands) assert.ok(steps.some(({ run = '' }) => pattern.test(run)), String(pattern));
  for (const pattern of scannerActions) assert.ok(steps.some(({ uses = '' }) => pattern.test(uses)), String(pattern));
});

test('the scanner timeout check rejects missing, late and unrecognized scanner steps', () => {
  const upload = { uses: './.github/actions/codeql-action', with: { phase: 'upload-sarif' } };
  const forms = [
    { uses: './.github/actions/checkov' }, { uses: 'JetBrains/qodana-action@sha' }, { uses: 'SonarSource/sonarqube-scan-action@sha' },
    { uses: './.github/actions/codeql-action', with: { phase: 'analyze' } }, { run: 'node scripts/scanners/snyk-scan.mjs test || test "$?" -eq 1' },
    { run: 'python scripts/scanners/run-qodana-python.py --results-dir out' }, { run: 'pmd check \\\n  --dir .' }, { run: '"$RUNNER_TEMP/govulncheck" ./...' },
  ];
  const violations = (steps, minutes = 20) => scannerTimeoutViolations({ job: { 'timeout-minutes': minutes, steps } }).length;
  for (const form of forms) {
    const label = form.uses ?? form.run;
    assert.equal(violations([form, upload]), 1, `${label}: no limit`);
    assert.equal(violations([{ ...form, 'timeout-minutes': '${{ inputs.limit }}' }, upload]), 1, `${label}: unknown limit`);
    assert.equal(violations([{ ...form, 'timeout-minutes': 16 }, upload]), 1, `${label}: too close to the job limit`);
    assert.equal(violations([{ ...form, 'timeout-minutes': 15 }, upload]), 0, label);
  }
  const [scanner] = forms;
  assert.equal(violations([{ ...scanner, 'timeout-minutes': 8 }, { ...scanner, 'timeout-minutes': 8 }]), 1, 'limits add up');
  const download = { uses: './.github/actions/download-verified', 'timeout-minutes': 8 };
  assert.equal(violations([download, { ...scanner, 'timeout-minutes': 8 }]), 1, 'a slow step before the scanner');
  assert.equal(violations([{ ...scanner, 'timeout-minutes': 8 }, download]), 0, 'a limit after the scanner');
  assert.equal(scannerTimeoutViolations({ job: { steps: [{ ...scanner, 'timeout-minutes': 8 }] } }).length, 1, 'no job limit');
  assert.equal(violations([{ run: 'new-scanner --sarif' }, upload]), 1, 'unrecognized scanner');
  assert.equal(violations([{ uses: './.github/actions/download-artifact' }, upload]), 0, 'upload of a downloaded report');
  assert.equal(violations([{ uses: './.github/actions/setup-node' }, { run: 'node --test scripts/scanners/snyk-scan.test.mjs' },
    { run: 'python -m ruff check scripts/scanners/run-qodana-python.py' }]), 0);
});

test('shared Claude settings grant no tools to the main-checkout review job', () => {
  // claude_review.yml reviews the PR head, but claude-code-action restores .claude/ from main
  // before Claude Code starts, so main's .claude/settings.json applies to the review job.
  // Prefix allow rules (node --test, go test -exec, git diff --output) would extend its
  // --allowedTools set; keep personal allow rules in .claude/settings.local.json.
  const settings = JSON.parse(readFileSync(join(root, '.claude/settings.json'), 'utf8'));
  assert.deepEqual(Object.keys(settings).filter((key) => !['$schema', 'hooks', 'attribution'].includes(key)), []);
  // Only turns the attribution text of commits and pull requests off.
  assert.deepEqual(settings.attribution, { commit: '', pr: '', sessionUrl: false });
  assert.deepEqual(Object.keys(settings.hooks).toSorted((a, b) => a.localeCompare(b)), ['PreToolUse', 'SessionStart']);
  const commands = (event) => settings.hooks[event].flatMap(({ hooks }) => hooks.map(({ command }) => command));
  // The guard only fires on edit tools, which the review job denies.
  assert.deepEqual(commands('PreToolUse'), ['node "$CLAUDE_PROJECT_DIR/scripts/agent-hooks/guard-generated.mjs"']);
  // SessionStart fires in every session, including the review job, where the script comes from the
  // PR checkout. The inline gate must decide before any repository file is read or executed.
  assert.deepEqual(commands('SessionStart'),
    ['[ "$CLAUDE_CODE_REMOTE" != "true" ] || bash "$CLAUDE_PROJECT_DIR/scripts/agent-env/session-start.sh"']);
  assert.doesNotMatch(workflow('claude_review'), /CLAUDE_CODE_REMOTE/, 'The review job must not enable the cloud setup hook');
});

test('cloud agent environments share one read-only, lockfile-only setup script', () => {
  const setup = 'bash scripts/agent-env/setup.sh';
  const copilot = workflow('copilot-setup-steps');
  // GitHub only runs a job with this exact name before the Copilot coding agent starts.
  assert.match(copilot, /^jobs:\n {2}copilot-setup-steps:\n/m);
  assert.match(copilot, /^permissions: \{}$/m);
  assert.match(copilot, /^ {4}permissions:\n {6}contents: read\n {4}\S/m);
  assert.doesNotMatch(copilot, /secrets\.|id-token|write\b/);
  assert.ok(copilot.trimEnd().endsWith(`run: ${setup}`), 'Dependency install runs last, after the CI toolchain actions');
  const cursor = JSON.parse(readFileSync(join(root, '.cursor/environment.json'), 'utf8'));
  assert.equal(cursor.install, setup);
  const script = readFileSync(join(root, 'scripts/agent-env/setup.sh'), 'utf8');
  for (const [command] of script.matchAll(/^\s*npm (?:ci|install)\b.*$/gm)) assert.match(command, /--ignore-scripts/, command);
  assert.doesNotMatch(script, /pip install|\bcurl\b|\bwget\b/, 'Install Python packages through the hash-locked CI installer');
  assert.match(script, /bash \.github\/actions\/install-python-dependencies\/install\.sh/);
  // Claude Code on the web: pins come from compose/.env and CI locks, and every download is verified.
  const toolchains = readFileSync(join(root, 'scripts/agent-env/cloud-toolchains.sh'), 'utf8');
  assert.match(toolchains, /compose\/\.env/);
  assert.equal((toolchains.match(/\bcurl\b/g) ?? []).length, 2, 'Only the Node.js archive and its checksum list');
  assert.match(toolchains, /SHASUMS256\.txt \| sha256sum --check --strict/);
  assert.match(toolchains, /node scripts\/ci\/release-lock\.mjs golangci-lint/);
  assert.match(toolchains, /bash \.github\/actions\/download-verified\/download\.sh/);
  assert.match(toolchains, /bash scripts\/ci\/install-workflow-tools\.sh/);
  assert.doesNotMatch(toolchains, /\| *(?:ba)?sh\b|sha256=[a-f0-9]{64}|--insecure|\s-k\s/, 'No piped installers, inline digests or disabled TLS checks');
  const sessionStart = readFileSync(join(root, 'scripts/agent-env/session-start.sh'), 'utf8');
  assert.match(sessionStart, /bash "\$root\/scripts\/agent-env\/setup\.sh" > "\$log" 2>&1/, 'Install logs stay out of the session context');
  // Without a cached setup-script run, the hook installs the toolchains itself, as root only and quietly.
  assert.match(sessionStart, /if \[\[ ! -f "\$env_file" && "\$\(id -u\)" == 0 ]]; then\n/);
  assert.match(sessionStart, /bash "\$root\/scripts\/agent-env\/cloud-toolchains\.sh" > "\$toolchain_log" 2>&1\n/);
  // A `go` that is not the Go toolchain (Codex images ship a board game) is reported as missing.
  assert.match(script, /go env GOVERSION 2>\/dev\/null <\/dev\/null \| sed -n 's\/\^go\\\(\[0-9]\[\^ ]\*\\\)\$\/\\1\/p'/);
  // An image's older golangci-lint is reported against the CI lock, not silently used.
  assert.match(script, /golangci-lint-lock\.json/);
});

test('Claude review stays label-only, read-only and limited to same-repository PRs into main', () => {
  const source = workflow('claude_review');
  assert.doesNotMatch(source, /zizmor: ignore/);
  const claude = parseYaml(source);
  // Exact shapes throughout: the action accumulates repeated --allowedTools, uses the last
  // --permission-mode, and takes unlisted inputs such as settings or plugins, so a
  // substring check would accept appended grants.
  assert.deepEqual(Object.keys(claude), ['name', 'on', 'permissions', 'jobs']);
  assert.deepEqual(claude.permissions, {});
  // Comment and review events cannot be filtered by author or text, so every bot comment
  // would register a skipped run. The action restores agent configuration from the PR's
  // base branch, so only PRs into main are reviewed.
  assert.deepEqual(claude.on, { pull_request: { types: ['labeled'], branches: ['main'] } });
  assert.deepEqual(Object.keys(claude.jobs), ['review', 'release-label']);

  const review = claude.jobs.review;
  // Workflow-level concurrency would let any other label's skipped run cancel a review.
  assert.deepEqual(Object.keys(review),
    ['name', 'if', 'concurrency', 'runs-on', 'timeout-minutes', 'permissions', 'steps']);
  assert.equal(review.if, "github.event.label.name == 'claude-review' && "
    + 'github.event.pull_request.head.repo.full_name == github.repository');
  assert.deepEqual(review.concurrency, {
    group: 'claude-review-pr-${{ github.event.pull_request.number }}',
    'cancel-in-progress': "${{ github.event_name == 'pull_request' }}",
  });
  assert.deepEqual(review.permissions, { contents: 'read', 'pull-requests': 'read', 'id-token': 'write' });
  assert.equal(review.steps.length, 4);
  const [checkout, stage, action, completed] = review.steps;
  // Trusted main only; the action fetches the PR head itself. This repository is public, so
  // that fetch needs no checkout credential (AUTOMATION.md covers a change of visibility).
  assert.match(checkout.uses, /^actions\/checkout@[a-f0-9]{40}$/);
  assert.deepEqual(checkout.with, { ref: 'refs/heads/main', 'persist-credentials': false });
  // The contract and every rule file it routes to come from main, read-only.
  assert.equal(stage.run, [
    "git ls-files -z -- .apm/instructions .apm/skills docs/AGENT_IMPLEMENTATION_MAP.md |",
    "  while IFS= read -r -d '' file; do",
    '    install -D -m 0444 -- "$file" "$RUNNER_TEMP/claude-review/$file"',
    '  done',
    'test -f "$RUNNER_TEMP/claude-review/.apm/skills/change-review/SKILL.md"',
    '',
  ].join('\n'));
  assert.deepEqual(Object.keys(action), ['name', 'id', 'uses', 'with']);
  assert.equal(action.id, 'review');
  assert.match(action.uses, /^anthropics\/claude-code-action@[a-f0-9]{40}$/);
  assert.match(source, /uses: anthropics\/claude-code-action@[a-f0-9]{40} # v\d+\.\d+\.\d+\n/);

  const inputs = action.with;
  assert.deepEqual(Object.keys(inputs).toSorted((a, b) => a.localeCompare(b)), [
    'additional_permissions', 'claude_args', 'claude_code_oauth_token', 'label_trigger', 'prompt', 'settings',
    'track_progress',
  ]);
  assert.equal(inputs.label_trigger, 'claude-review');
  assert.equal(inputs.track_progress, 'true');
  // The secrets context is case-insensitive and reachable as secrets['X'] or toJSON(secrets):
  // any key or string naming it, outside the OAuth token input, fails.
  const secretUses = [];
  (function walk(value, path) {
    if (typeof value === 'string') {
      if (/\bsecrets\b/i.test(value)) secretUses.push([path.join('.'), value]);
    } else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if (/\bsecrets\b/i.test(key)) secretUses.push([[...path, key].join('.'), key]);
        walk(child, [...path, key]);
      }
    }
  })(claude, []);
  assert.deepEqual(secretUses,
    [['jobs.review.steps.2.with.claude_code_oauth_token', '${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}']]);
  // The action merges these over defaults of contents, pull_requests and issues: write, so
  // every default is listed. Repository contents stay read-only; pull-request write is for
  // the tracking and inline comments, the only writes the tool allowlist permits.
  assert.deepEqual(inputs.additional_permissions.trimEnd().split('\n'),
    ['contents: read', 'pull_requests: write', 'issues: read', 'actions: read', 'checks: read']);
  // Written to the user settings layer. The action stores its app token in the origin URL in
  // .git/config, and the tokens are in /proc/self/environ: reads stay in the working
  // directories and out of .git. Only root agent files are restored from main, so nested
  // instruction files from the PR head (and its copies under .claude-pr/) must not load.
  // track_progress selects tag mode, which adds bare Glob, Grep, LS and Read allow rules;
  // blockReadsOutsideWorkingDirectories is what keeps those reads inside the working
  // directories (checked with the Claude Code version the action installs).
  assert.deepEqual(JSON.parse(inputs.settings), {
    permissions: {
      blockReadsOutsideWorkingDirectories: true,
      deny: ['Read(/${{ github.workspace }}/.git/**)'],
    },
    claudeMdExcludes: ['**/CLAUDE.md', '**/CLAUDE.local.md', '**/AGENTS.md', '**/.claude/rules/**'],
  });
  // Inside the working directories Read, Grep and Glob need no allow rule; tag mode adds
  // bare ones regardless. git diff/log/show accept --output, which writes runner files.
  assert.equal(inputs.claude_args, [
    '--model claude-opus-5-5',
    '--effort xhigh',
    '--permission-mode default',
    '--add-dir ${{ runner.temp }}/claude-review',
    '--allowedTools "mcp__github_inline_comment__create_inline_comment,'
      + 'Bash(gh pr diff:*),Bash(gh pr view:*),Bash(gh pr checks:*)"',
    // The step after the review reads this result.
    `--json-schema '${JSON.stringify({
      type: 'object',
      properties: { complete: { type: 'boolean' } },
      required: ['complete'],
      additionalProperties: false,
    })}'`,
    // The action stops at the first result, so work that ends later would be lost.
    '--disallowedTools "Agent,CronCreate,Monitor,ScheduleWakeup,Edit,MultiEdit,Write,NotebookEdit,'
      + 'Bash(git add:*),Bash(git rm:*),Bash(git commit:*),Bash(git push:*),Bash(env:*),Bash(printenv:*)"',
  ].join(' '));

  // Without this step a review that stopped halfway, or never ran, passes. A missing result
  // must count as incomplete.
  assert.deepEqual(Object.keys(completed), ['name', 'if', 'run']);
  assert.equal(completed.if, "fromJSON(steps.review.outputs.structured_output || '{}').complete != true");
  assert.match(completed.run, /\nexit 1\n$/);

  const prompt = inputs.prompt.replaceAll(/\s+/g, ' ');
  assert.ok(prompt.includes('Set `complete` in the structured result to true only after you have reviewed every changed area'));
  // The contract and the rules it routes to are read from the copies staged from main.
  assert.ok(prompt.includes('Follow the review contract at ${{ runner.temp }}/claude-review/.apm/skills/change-review/SKILL.md.'));
  assert.ok(prompt.includes('the rule files it routes to: `.apm/instructions/`, `.apm/skills/` and '
    + '`docs/AGENT_IMPLEMENTATION_MAP.md`. Read those rules only from the staged copies.'));
  // claudeMdExcludes also stops the trusted root files loading, so the prompt names them.
  assert.ok(prompt.includes('Read `AGENTS.md` in the working directory first'));
  // gh pr checks --watch would hold the job until its timeout.
  assert.ok(prompt.includes('CI results with `gh pr checks ${{ github.event.pull_request.number }}` (without `--watch`)'));
  // The action's built-in prompt suggests git diff; steer Claude to the allowed command.
  assert.ok(prompt.includes('Get the diff with `gh pr diff '));
  // Every path the action restores from main is routed to the PR's copy under .claude-pr/.
  const routing = /except that the action restores (.+?) from main and keeps the pull request's versions under `\.claude-pr\/<original path>`/.exec(prompt);
  assert.ok(routing, 'The prompt must route restored paths to .claude-pr/');
  assert.deepEqual([...routing[1].matchAll(/`([^`]+)`/g)].map((match) => match[1]), [
    '.claude/', '.mcp.json', '.claude.json', '.gitmodules', '.ripgreprc', 'CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', '.husky/',
  ]);

  const release = claude.jobs['release-label'];
  assert.deepEqual(Object.keys(release), ['name', 'needs', 'if', 'runs-on', 'timeout-minutes', 'permissions', 'steps']);
  assert.equal(release.needs, 'review');
  assert.equal(release.if, "always() && needs.review.result != 'skipped'");
  assert.deepEqual(release.permissions, { actions: 'read', issues: 'read', 'pull-requests': 'write' });
  // Inline and without checkout: a default checkout is the PR merge commit, which must not
  // run with this write token.
  assert.equal(release.steps.length, 1);
  const [cleanup] = release.steps;
  assert.deepEqual(Object.keys(cleanup), ['name', 'shell', 'env', 'run']);
  assert.equal(cleanup.shell, 'bash');
  assert.deepEqual(cleanup.env, {
    GH_TOKEN: '${{ github.token }}',
    LABEL: 'claude-review',
    PR_NUMBER: '${{ github.event.pull_request.number }}',
    REPOSITORY: '${{ github.repository }}',
    RUN_ID: '${{ github.run_id }}',
  });
  // The fake gh in the cleanup tests below prints what these queries return, so pin them.
  const joined = cleanup.run.replaceAll(/ *\\\n */g, ' ');
  for (const query of [
    'gh api "repos/$REPOSITORY/actions/runs/$RUN_ID" --jq .run_started_at',
    'gh api --paginate "repos/$REPOSITORY/issues/$PR_NUMBER/events" '
      + '--jq ".[] | select(.event == \\"labeled\\" and .label.name == \\"$LABEL\\") | .created_at" | sort | tail -n 1',
  ]) assert.ok(joined.includes(query), `Label cleanup must query: ${query}`);
  assert.doesNotMatch(cleanup.run, /\|\| *(?:echo|true)\b/, 'Label removal failures must not be swallowed');
});

// Runs the label cleanup as GitHub does for `shell: bash`, with a fake gh on PATH. The fake
// prints what the real jq filters would (event times one per line, unsorted), fails a lookup
// on request after any partial output, and records each label removal.
const fakeGh = String.raw`#!/usr/bin/env bash
case "$*" in
  *actions/runs/*)
    [[ $FAKE_LOOKUP == runs-fail ]] && { echo 'gh: Server Error (HTTP 502)' >&2; exit 1; }
    printf '%s\n' "$FAKE_STARTED" ;;
  *issues/*/events*)
    for time in $FAKE_EVENTS; do printf '%s\n' "$time"; done
    [[ $FAKE_LOOKUP == events-fail ]] && { echo 'gh: Server Error (HTTP 502)' >&2; exit 1; }
    exit 0 ;;
  *'--method DELETE'*)
    echo delete >> "$FAKE_GH_LOG"
    case $FAKE_DELETE in
      404) echo 'gh: Not Found (HTTP 404)' >&2; exit 1 ;;
      500) echo 'gh: Server Error (HTTP 500)' >&2; exit 1 ;;
    esac ;;
  *) echo "unexpected gh call: $*" >&2; exit 2 ;;
esac
`;
const noBash = spawnSync('bash', ['--version'], { encoding: 'utf8' }).error?.code === 'ENOENT'
  ? 'Bash is required to run the label cleanup' : false;

function runLabelCleanup(t, env) {
  const [cleanup] = parseYaml(workflow('claude_review')).jobs['release-label'].steps;
  const posix = (value) => value.replaceAll('\\', '/');
  const directory = temporaryDirectory(t, 'claude-label-cleanup-');
  const bin = join(directory, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), fakeGh);
  chmodSync(join(bin, 'gh'), 0o755);
  const script = join(directory, 'cleanup.sh');
  writeFileSync(script, cleanup.run);
  const log = join(directory, 'gh.log');
  writeFileSync(log, '');
  const command = 'bin="$FAKE_BIN"; command -v cygpath >/dev/null && bin="$(cygpath -u "$FAKE_BIN")"\n'
    + 'export PATH="$bin:$PATH"\nbash --noprofile --norc -eo pipefail "$CLEANUP_SCRIPT"';
  const result = spawnSync('bash', ['--noprofile', '--norc', '-c', command], {
    encoding: 'utf8',
    timeout: 30_000,
    env: {
      ...process.env, FAKE_BIN: posix(bin), CLEANUP_SCRIPT: posix(script), FAKE_GH_LOG: posix(log),
      GH_TOKEN: 'unused', LABEL: cleanup.env.LABEL, PR_NUMBER: '657', REPOSITORY: 'owner/repo', RUN_ID: '42',
      FAKE_STARTED: '2026-12-07T21:45:40Z', FAKE_EVENTS: '', FAKE_LOOKUP: '', FAKE_DELETE: 'ok', ...env,
    },
  });
  return { ...result, deleted: readFileSync(log, 'utf8').includes('delete') };
}

// A re-label after the run started is a newer request, whatever this run's result: its label
// stays for that review. When the check cannot decide, the label stays with a warning. Only
// a 404 means the label is already gone; other removal failures are reported.
for (const [name, env, deleted, message] of [
  ['removes the label when every request predates the run',
    { FAKE_EVENTS: '2026-12-07T21:45:31Z 2026-12-06T10:00:00Z' }, true, 'Removed the claude-review label'],
  ['removes the label when no request event is found', {}, true, 'Removed the claude-review label'],
  ['leaves a newer request its label', { FAKE_EVENTS: '2026-12-07T21:47:02Z 2026-12-07T21:45:31Z' }, false,
    '::notice::A newer review request supersedes this run'],
  ['keeps the label when a request ties with the run start', { FAKE_EVENTS: '2026-12-07T21:45:40Z' }, false,
    '::warning::A review request has the same time as this run\'s start'],
  ['keeps the label when the run lookup fails', { FAKE_LOOKUP: 'runs-fail' }, false,
    '::warning::Could not check for a newer review request'],
  ['keeps the label when the event lookup fails after partial output',
    { FAKE_LOOKUP: 'events-fail', FAKE_EVENTS: '2026-12-07T21:45:31Z' }, false, '::warning::Could not check for a newer review request'],
  ['keeps the label when the run start is not a timestamp', { FAKE_STARTED: 'null' }, false,
    '::warning::Could not check for a newer review request'],
  ['reports a label that is already gone', { FAKE_DELETE: '404' }, true, '::notice::The claude-review label was already removed'],
  ['reports other removal failures', { FAKE_DELETE: '500' }, true, '::warning::Could not remove the claude-review label'],
]) {
  test(`Claude review label cleanup ${name}`, { skip: noBash }, (t) => {
    const result = runLabelCleanup(t, env);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.deleted, deleted, result.stdout + result.stderr);
    assert.ok(result.stdout.includes(message), result.stdout + result.stderr);
    if (env.FAKE_DELETE === '500') assert.match(result.stderr, /HTTP 500/);
  });
}

test('Codex Security scans only labeled, trusted PR snapshots with a step-scoped API key', () => {
  const source = workflow('codex-security');
  assert.match(source, /^on:\n {2}pull_request:\n {4}types: \[labeled]\n {4}branches: \[main]\n\npermissions: \{}$/m);
  assert.match(source, /github\.event\.label\.name == 'codex-security' &&\n +github\.event\.pull_request\.state == 'open' &&\n +github\.event\.pull_request\.head\.repo\.full_name == github\.repository &&\n +github\.event\.pull_request\.user\.login != 'dependabot\[bot]' &&\n +github\.actor != 'dependabot\[bot]'/);
  assert.match(source, /^ {4}concurrency:\n {6}group: codex-security-pr-\$\{\{ github\.event\.pull_request\.number }}/m);
  assert.match(source, /^ {4}permissions:\n {6}contents: read\n {4}steps:/m);
  assert.match(source, /ref: \$\{\{ github\.event\.pull_request\.head\.sha }}\n +fetch-depth: 0\n +persist-credentials: false/);
  assert.deepEqual([...source.matchAll(/^ +uses: ([^@]+)@/gm)].map((match) => match[1]), [
    'actions/checkout', 'openai/codex-security',
  ]);
  assert.doesNotMatch(source, /^ +(?:run|continue-on-error|dry-run):/m);
  const scan = source.split('      - name: Scan PR changes\n')[1];
  assert.match(scan, /uses: openai\/codex-security@[a-f0-9]{40} # action-v\d+\.\d+\.\d+/);
  assert.match(scan, /scope: diff\n +max-cost: '5'\n +fail-on-severity: high/);
  assert.match(scan, /verbose: 'false'\n +summary: 'true'\n +annotations: 'false'\n +upload-artifacts: 'false'/);
  assert.match(scan, /env:\n +OPENAI_API_KEY: \$\{\{ secrets\.CODEX_SECURITY_API_KEY }}/);
  assert.equal((source.match(/secrets\./g) || []).length, 1);
});

test('coverage is the single Go/Django test owner, including weekly scans', () => {
  assert.doesNotMatch(workflow('go_quality'), /run: go test/);
  assert.match(workflow('go_coverage'), /go test \.\/\.\.\. -race -count=1/);
  assert.doesNotMatch(workflow('django_python_quality'), /manage.py test|needs: common/);
  assert.match(workflow('django_python_coverage'), /manage.py test obbench_django_common.tests/);
  assert.match(workflow('sonar'), /^ {2}schedule:/m);
  for (const name of ['go_coverage', 'django_python_coverage']) assert.ok(workflow('sonar').includes(`uses: ./.github/workflows/${name}.yml`));
  assert.match(workflow('django_python_coverage'), /include-hidden-files: 'true'/);
});

test('Django quality has one Ruff installation and independent semantic analysis', () => {
  const quality = workflow('django_python_quality');
  assert.deepEqual([...quality.matchAll(/^ {2}([a-z]+):$/gm)].map((match) => match[1])
    .filter((name) => ['common', 'modules', 'qodana'].includes(name)), ['common', 'qodana']);
  assert.equal((quality.match(/uses: \.\/\.github\/actions\/install-python-dependencies/g) || []).length, 1);
  assert.doesNotMatch(quality, /local-project:|compileall|run: .*manage\.py|requirements\.txt/);
  for (const operation of ['check', 'format --check']) {
    assert.ok(quality.includes(`python -m ruff ${operation} services/python/django/gunicorn/common services/python/django/gunicorn/WSGI services/python/django/gunicorn/ASGI`));
  }
  for (const runtime of ['WSGI', 'ASGI']) assert.ok(quality.includes(`${runtime}/requirements-dev.txt`));
  assert.match(quality, /test_sync_build_locks\.py/);
  assert.match(quality, /test_qodana_python\.py/);
  assert.doesNotMatch(quality, /^ +run: .*sync_build_locks\.py --check/m);
  assert.match(workflow('framework_versions'), /python services\/python\/django\/gunicorn\/sync_build_locks\.py --check/);
  const qodana = quality.split('\n  qodana:\n')[1];
  assert.doesNotMatch(qodana, /^ +needs:/m);
  // Single-commit checkout: the provenance helper needs no history.
  assert.doesNotMatch(qodana, /fetch-depth:/);
});

test('Django runtime environments install coverage without Ruff or repeated system checks', () => {
  const coverage = workflow('django_python_coverage');
  assert.doesNotMatch(coverage, /requirements-dev\.txt|ruff|compileall|manage\.py[" ]+check/);
  assert.equal((coverage.match(/manage\.py test obbench_django_common\.tests/g) || []).length, 1);
  assert.match(coverage, /default test runner performs system checks/);
  assert.match(coverage, /\.github\/requirements\/coverage\.in/);
  for (const runtime of ['WSGI', 'ASGI']) assert.ok(coverage.includes(`module_dir: services/python/django/gunicorn/${runtime}`));
});

test('pip cache keys track consumed locks rather than unrelated workflow requirements', () => {
  for (const name of ['django_python_quality', 'django_python_coverage', 'snyk-security']) {
    const source = workflow(name);
    const blocks = [...source.matchAll(/cache: pip\n +cache-dependency-path: \|\n((?: +[^\n]+\n)+?)(?=\n| {6}- name:)/g)];
    assert.ok(blocks.length > 0, `${name}: pip caching must remain enabled`);
    for (const [, block] of blocks) {
      assert.ok(!block.includes('.github/requirements/**'), name);
      for (const file of ['pip.in', 'pip.txt', 'python-ci.txt']) assert.ok(block.includes(`.github/requirements/${file}`), `${name}: ${file}`);
    }
  }
});

test('coverage inventory supplies both JVM consumers without changing module identities', () => {
  for (const module of modules) assert.ok(existsSync(join(root, module.module_dir, 'pom.xml')));
  assert.match(workflow('java_coverage'), /matrix: \$\{\{ fromJSON\(needs.inventory.outputs.matrix\) }}/);
  assert.match(workflow('codeql'), /node scripts\/coverage\/java-modules.mjs --paths/);
});

test('Pages preserves its trust boundary and producer catalog contracts', () => {
  const pages = workflow('pages');
  assert.equal((pages.match(/ref: refs\/heads\/main/g) || []).length, 4);
  assert.equal((pages.match(/ref: \$\{\{ needs.inventory.outputs.source_sha }}/g) || []).length, 0);
  assert.deepEqual([...pages.matchAll(/^ +ref: (.+)$/gm)].map((match) => match[1]), Array(4).fill('refs/heads/main'));
  assert.equal((pages.match(/EXPECTED_SHA: \$\{\{ needs.inventory.outputs.source_sha }}/g) || []).length, 3);
  assert.equal((pages.match(/CHECKED_OUT_SHA: \$\{\{ steps.checkout.outputs.commit }}/g) || []).length, 3);
  assert.equal((pages.match(/run: test "\$CHECKED_OUT_SHA" = "\$EXPECTED_SHA"/g) || []).length, 3);
  assert.equal((pages.match(/uses: actions\/checkout@[^\n]+NOSONAR/g) || []).length, 3);
  assert.match(pages, /head_repository.full_name == github.repository/);
  assert.match(pages, /needs: \[inventory, docs, collect]/);
  assert.match(pages, /max-parallel: 5/);
  assert.match(pages, /REPORT_PRODUCER: \$\{\{ matrix.producer.producer }}/);
  assert.match(pages, /REPORT_ARTIFACT: \$\{\{ matrix.producer.report }}/);
  for (const producer of catalog) {
    assert.ok(pages.includes(producer.name));
    const source = workflow(producer.workflow.replace('.yml', ''));
    for (const report of producer.reports) {
      assert.ok(source.includes(report.artifact) || (producer.id === 'qodana' && source.includes('qodana-report-${{ matrix.name }}')), report.artifact);
    }
  }
});

test('Pages downloads each producer report into its own artifact directory', () => {
  const pages = workflow('pages');
  // One collect job per producer stages both scopes without sharing directories or runs.
  assert.match(pages, /^ {4}name: Collect \$\{\{ matrix\.producer\.id }}\n/m);
  assert.doesNotMatch(pages, /scope: \[live, stage]|matrix\.scope/);
  const steps = ['download', 'download_second'];
  for (const scope of ['live', 'stage']) {
    const source = pages.split(`        id: source_${scope}\n`)[1].split('\n      - name: ')[0];
    assert.ok(source.includes(`REPORT_SCOPE: ${scope}\n`));
    assert.ok(source.includes('run: node scripts/pages/github-reports.mjs collect'));
    for (const [index, id] of steps.entries()) {
      const entry = `matrix.producer.reports[${index}].artifact`;
      const step = pages.split(`        id: ${id}_${scope}\n`)[1].split('\n      - name: ')[0];
      const condition = `steps.source_${scope}.outputs.run_id != ''` + (index ? ` && ${entry} != ''` : '');
      assert.ok(step.includes(`if: ${condition}\n`), `${scope} ${id}`);
      assert.ok(step.includes(`pattern: \${{ ${entry} }}\n`));
      assert.ok(step.includes(`path: .collected-${scope}/\${{ ${entry} }}/\n`));
      assert.ok(step.includes(`run-id: \${{ steps.source_${scope}.outputs.run_id }}`));
      assert.ok(step.includes('uses: ./.github/actions/download-artifact'));
    }
    const finish = pages.split(`      - name: Record ${scope} download outcomes\n`)[1].split('\n      - name: ')[0];
    assert.ok(finish.includes(`REPORT_SCOPE: ${scope}\n`));
    assert.ok(finish.includes(`DOWNLOAD_OUTCOME: \${{ steps.download_${scope}.outcome }}`));
    assert.ok(finish.includes(`SECOND_DOWNLOAD_OUTCOME: \${{ steps.download_second_${scope}.outcome }}`));
  }
  for (const producer of collectionPlan) {
    assert.ok(producer.reports.length > 0 && producer.reports.length <= steps.length, producer.id);
    for (const report of producer.reports) assert.match(report.artifact, /^[a-z0-9-]+$/);
  }
});

test('manual dashboard quality runs as a Pages report producer without running a Sonar scan', () => {
  const coordinator = workflow('sonar');
  const dashboard = workflow('nextjs_dash_quality');
  const producer = catalog.find(({ id }) => id === 'nextjs');
  assert.match(coordinator, /workflow_dispatch:\n +inputs:\n +dashboard_only:\n +description: .+\n +type: boolean\n +default: false/);
  for (const job of ['java', 'go', 'python']) {
    assert.match(coordinator, new RegExp(String.raw`^  ${job}:\n {4}if: \$\{\{ !inputs\.dashboard_only }}$`, 'm'));
  }
  assert.match(coordinator, / {2}dashboard:\n(?: {4}#.*\n)* {4}uses: \.\/\.github\/workflows\/nextjs_dash_quality.yml/);
  assert.match(coordinator, / {2}scan:\n[^]*? {4}if: >-\n {6}!inputs\.dashboard_only &&/);
  assert.doesNotMatch(dashboard, /^ {2}workflow_dispatch:/m);
  assert.equal(producer.workflow, 'sonar.yml');
  assert.ok(workflow('pages').includes(producer.name));
  assert.ok(dashboard.includes(`name: ${producer.reports[0].artifact}`));
});

test('Pages restores compiled docs without cache writes on workflow_run and rebuilds on misses', () => {
  const docs = workflow('pages').split('\n  docs:\n')[1].split('\n  collect:\n')[0];
  const cache = docs.split('      - name: Restore compiled documentation\n')[1].split('      - name: Set up Ruby\n')[0];
  assert.match(cache, /uses: \.\/\.github\/actions\/cache/);
  assert.match(cache, /path: _site\n/);
  assert.match(cache, /restore-only: \$\{\{ github.event_name == 'workflow_run' }}/);
  assert.equal((docs.match(/if: steps.site-cache.outputs.cache-hit != 'true'/g) || []).length, 2);
  assert.match(docs, /bundle exec jekyll build --destination \.\.\/_site/);
  assert.match(docs, /name: Upload base site/);
  assert.doesNotMatch(docs, /actions: write|cache-mode: write/);
});

test('Pages uploads the hidden report collection and retains missing-file failures', () => {
  const pages = workflow('pages');
  for (const scope of ['live', 'stage']) {
    const upload = pages.split(`      - name: Upload ${scope} report collection\n`)[1]?.split('\n      - name: ')[0].split('\n  build:')[0];
    assert.ok(upload, `${scope} collection upload step must exist`);
    assert.match(upload, /uses: \.\/\.github\/actions\/upload-artifact/);
    assert.ok(upload.includes(`name: collection-${scope}-\${{ matrix.producer.id }}\n`));
    assert.ok(upload.includes(`path: .collected-${scope}/\n`));
    assert.match(upload, /include-hidden-files: 'true'/);
    assert.match(upload, /if-no-files-found: error/);
  }
});

test('the repository landing page uses the root README', () => {
  assert.ok(existsSync(join(root, 'README.md')));
  assert.ok(!readdirSync(join(root, '.github')).some((name) => /^readme(?:\.|$)/i.test(name)),
    'A .github README takes precedence over the root README');
  assert.ok(existsSync(join(root, '.github/AUTOMATION.md')));
});

test('unfiltered validation enforces shell, security, request-boundary and Pages tests', () => {
  const source = workflow('workflow_quality');
  assert.doesNotMatch(source, /^ +paths:/m);
  for (const tool of ['actionlint', 'shellcheck', 'zizmor', 'scripts/pages/*.test.mjs', 'npm run check --prefix scripts/quality', 'npm test --prefix scripts/quality']) assert.ok(source.includes(tool));
  assert.match(source, /--require-hashes/);
  const snyk = workflow('snyk-security');
  assert.match(snyk, /snyk-version: v\d+\.\d+\.\d+/);
  assert.doesNotMatch(snyk, /^ {6}SNYK_TOKEN:/m, 'Token must not be job-wide');
  assert.match(readFileSync(join(root, 'qodana.yaml'), 'utf8'), /qodana-jvm-community:\S+@sha256:[a-f0-9]{64}/);
});

test('every job that runs the scripts/ci tests installs their pinned dependencies first', () => {
  // workflow-policy.test.mjs imports yaml from scripts/ci, so a job that runs it, by name
  // or through a glob over scripts/ci, fails with ERR_MODULE_NOT_FOUND without the install.
  const install = 'npm ci --prefix scripts/ci --ignore-scripts --no-audit --no-fund';
  const runsCiTests = (run) => /\bnode --test\b/.test(run)
    && /scripts\/(?:ci\/(?:workflow-policy|\*)\.test\.mjs|\{[^}\s]*\bci\b[^}\s]*}\/\*\.test\.mjs)/.test(run);
  let callers = 0;
  for (const file of readdirSync(join(root, '.github/workflows'))) {
    for (const [id, job] of Object.entries(parseYaml(workflow(basename(file, '.yml'))).jobs)) {
      const runs = (job.steps ?? []).map((step) => step.run ?? '');
      const first = runs.findIndex(runsCiTests);
      if (first < 0) continue;
      callers += 1;
      assert.ok(runs.slice(0, first).some((run) => run.split('\n').some((line) => line.trim() === install)),
        `${file}/${id} must run \`${install}\` before the scripts/ci tests`);
    }
  }
  assert.ok(callers >= 2, 'Expected Workflow Quality and Sonar to run the scripts/ci tests');
});

test('every job that runs the Dockerfile policy test sets up Go from the resolver module first and logs in to Docker Hub', () => {
  // dockerfile-policy.test.mjs builds .github/dockerfile-resolver, so a job that runs it,
  // by name or through a glob over scripts/ci, needs that module's Go version first.
  const runsPolicy = (run) => /\bnode --test\b/.test(run)
    && /scripts\/(?:ci\/(?:dockerfile-policy|\*)\.test\.mjs|\{[^}\s]*\bci\b[^}\s]*}\/\*\.test\.mjs)/.test(run);
  const setsUpGo = (step) => step.uses === './.github/actions/setup-go'
    && step.with?.['go-version-file'] === '.github/dockerfile-resolver/go.mod'
    && step.with?.['cache-dependency-path'] === '.github/dockerfile-resolver/go.sum';
  let callers = 0;
  for (const file of readdirSync(join(root, '.github/workflows'))) {
    const document = parseYaml(workflow(basename(file, '.yml')));
    for (const [id, job] of Object.entries(document.jobs)) {
      const steps = job.steps ?? [];
      const first = steps.findIndex((step) => runsPolicy(step.run ?? ''));
      if (first < 0) continue;
      callers += 1;
      assert.ok(steps.slice(0, first).some(setsUpGo), `${file}/${id} must set up Go from .github/dockerfile-resolver/go.mod before the Dockerfile policy test`);
    }
    // Anonymous Docker Hub lookups share the runner IP's pull limit. Only the steps
    // that run the test receive the login: once it is taken from them, no workflow,
    // job or step may mention it.
    for (const [id, job] of Object.entries(document.jobs)) {
      for (const step of (job.steps ?? []).filter(({ run }) => runsPolicy(run ?? ''))) {
        for (const name of ['DOCKERHUB_USERNAME', 'DOCKERHUB_TOKEN']) {
          assert.equal(step.env?.[name], `\${{ secrets.${name} }}`, `${file}/${id}: ${name} in step ${step.name}`);
          delete step.env[name];
        }
      }
    }
    assert.doesNotMatch(JSON.stringify(document), /dockerhub_/i, `${file} exposes the Docker Hub login outside the Dockerfile policy test step`);
  }
  assert.ok(callers >= 2, 'Expected Workflow Quality and Sonar to run the Dockerfile policy test');
  // Workflow Quality also checks the module the test builds.
  const quality = workflow('workflow_quality');
  for (const check of ['mod verify', 'mod tidy -diff', 'vet ./...', 'test ./...']) {
    assert.ok(quality.includes(`go -C .github/dockerfile-resolver ${check}`), check);
  }
  assert.ok(quality.includes('gofmt -l .github/dockerfile-resolver'));
});

// Renovate's go get leaves stale go.sum entries, and records no module checksums in a
// module without Go source (.github/go-tools, PR #689); only go mod tidy fixes both.
test('Renovate tidies every tracked Go module after updates', () => {
  const { packageRules } = JSON.parse(readFileSync(join(root, 'renovate.json'), 'utf8'));
  // A rule narrowed by package, dependency type or update type would skip other updates.
  const tidies = packageRules.filter((rule) => rule.postUpdateOptions?.includes('gomodTidy')
    && rule.matchManagers?.includes('gomod') && rule.enabled !== false
    && Object.keys(rule).every((key) => ['description', 'matchManagers', 'matchFileNames', 'postUpdateOptions'].includes(key)));
  const listing = spawnSync('git', ['ls-files', '--', '*go.mod'], { cwd: root, encoding: 'utf8' });
  assert.equal(listing.status, 0);
  const goModules = listing.stdout.split('\n').filter((file) => basename(file) === 'go.mod');
  assert.ok(goModules.length >= 4, 'Expected the Go services, CI tools and Dockerfile resolver modules');
  for (const file of goModules) {
    assert.ok(tidies.some(({ matchFileNames }) => matchFileNames?.some((pattern) => posix.matchesGlob(file, pattern))),
      `${file} needs a Renovate gomod rule with postUpdateOptions ["gomodTidy"]`);
  }
});

// Replaces Semgrep's excluded npm-missing-minimum-release-age rule with the Renovate npm age.
test('every npm config enforces the Renovate release age with a capable npm', () => {
  const { packageRules } = JSON.parse(readFileSync(join(root, 'renovate.json'), 'utf8'));
  const registry = packageRules.find(({ matchDatasources }) => matchDatasources?.includes('npm'));
  const age = /^(\d+) days?$/.exec(registry.minimumReleaseAge);
  assert.ok(age, 'Renovate npm minimumReleaseAge must be whole days');
  const listing = spawnSync('git', ['ls-files', '*.npmrc'], { cwd: root, encoding: 'utf8' });
  assert.equal(listing.status, 0);
  const files = listing.stdout.split('\n').filter(Boolean);
  assert.deepEqual(files.toSorted((a, b) => a.localeCompare(b)), ['scripts/ci/.npmrc', 'scripts/pages/.npmrc', 'scripts/quality/.npmrc']);
  for (const file of files) {
    const settings = readFileSync(join(root, file), 'utf8').split(/\r?\n/)
      .filter((line) => line.trim() && !line.startsWith('#') && !line.startsWith(';'))
      .map((line) => line.split('=').map((part) => part.trim()));
    const values = (key) => settings.filter(([name]) => name === key).map(([, value]) => value);
    assert.equal(values('min-release-age').length, 1, `${file} must set min-release-age once`);
    assert.match(values('min-release-age')[0], /^\d+$/, file);
    assert.ok(Number(values('min-release-age')[0]) >= Number(age[1]), `${file} must wait at least the Renovate npm age`);
    assert.deepEqual(values('engine-strict'), ['true'], file);
    const manifest = JSON.parse(readFileSync(join(root, file.replace(/\.npmrc$/, 'package.json')), 'utf8'));
    assert.equal(manifest.engines?.npm, '>=11.10.0', `${file} needs npm with min-release-age support`);
  }
});

test('Every Maven wrapper is one self-contained script at its declared version', () => {
  const listing = spawnSync('git', ['ls-files', 'services/java/**/.mvn/wrapper/*', 'services/java/**/mvnw'], { cwd: root, encoding: 'utf8' });
  assert.equal(listing.status, 0);
  const tracked = listing.stdout.split('\n').filter(Boolean);
  const files = tracked.filter((file) => file.endsWith('/maven-wrapper.properties'));
  assert.ok(files.length > 0);
  assert.equal(tracked.filter((file) => file.endsWith('/mvnw')).length, files.length, 'Every mvnw needs its own properties');
  const wrappers = files.map((file) => {
    const text = readFileSync(join(root, file), 'utf8');
    // mvnw reads properties with `read`, which skips a final line without a newline.
    assert.ok(text.endsWith('\n'), `${file} must end with a newline`);
    const entries = text.split(/\r?\n/).filter((line) => !line.startsWith('#') && line.includes('=')).map((line) => line.split('='));
    // A wrapperUrl or wrapper checksum has no effect without a jar, so it would only suggest a check that never runs.
    assert.deepEqual(entries.map(([name]) => name).filter((name) => /^wrapper(?!Version$)/.test(name)), [], file);
    const [version, type] = ['wrapperVersion', 'distributionType'].map((key) => {
      const values = entries.filter(([name]) => name === key).map(([, value]) => value);
      assert.equal(values.length, 1, `${file} must declare ${key} once`);
      return values[0];
    });
    assert.equal(type, 'only-script', file);
    const script = readFileSync(join(root, file.replace('.mvn/wrapper/maven-wrapper.properties', 'mvnw')), 'utf8');
    assert.ok(script.includes(`\n# Apache Maven Wrapper startup batch script, version ${version}\n`), `${file} must match the version in mvnw`);
    // Renovate can bump the version comment without regenerating the script; the installer call holds the real version.
    assert.ok(script.includes(`"$installerUrl" "$(native_path "$MAVEN_HOME")" "$MVN_CMD" "${version}" `), `${file}: regenerate mvnw for ${version}`);
    return script;
  });
  assert.equal(new Set(wrappers).size, 1, 'Every module must use the same mvnw');
});

test('Java image builds never copy a leftover Maven wrapper jar', () => {
  // Docker applies the last matching rule, so no re-include may follow this one.
  const rules = readFileSync(join(root, 'services/java/.dockerignore'), 'utf8').split(/\r?\n/)
    .map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
  assert.equal(rules.at(-1), '**/.mvn/wrapper/maven-wrapper.jar');
});

test('Renovate proposes Maven wrapper updates only through the wrapper properties', () => {
  const { packageRules } = JSON.parse(readFileSync(join(root, 'renovate.json'), 'utf8'));
  const rules = packageRules.filter(({ matchManagers }) => matchManagers?.includes('maven-wrapper'));
  const proposed = rules.filter(({ matchPackageNames }) => matchPackageNames?.includes('org.apache.maven.wrapper:maven-wrapper'));
  assert.equal(proposed.length, 1);
  assert.notEqual(proposed[0].enabled, false);
  assert.match(proposed[0].prBodyNotes.join('\n'), /`sh mvnw org\.apache\.maven\.plugins:maven-wrapper-plugin:<new version>:wrapper -Dtype=only-script/);
  // As a package file of its own, mvnw would get a new version comment above its old code.
  const scripts = rules.filter(({ matchFileNames }) => matchFileNames?.includes('services/java/**/mvnw'));
  assert.deepEqual(scripts.map(({ enabled, matchPackageNames }) => ({ enabled, matchPackageNames })), [{ enabled: false, matchPackageNames: undefined }]);
});

test('Renovate verifies the main revision before executing repository code', () => {
  const source = workflow('renovate_framework_sync');
  assert.match(source, /branches: \[main]/);
  assert.match(source, /^permissions: \{}$/m);
  const jobs = source.split(/^ {2}(?:synchronize|generate-apm|publish-apm):\s*$/m).slice(1);
  assert.equal(jobs.length, 3);
  for (const job of jobs) {
    assert.match(job, /^ {4}permissions:\n {6}contents: read\n {6}pull-requests: read\n {4}\S/m);
    assert.deepEqual([...job.matchAll(/^ +ref: (.+)$/gm)].map((match) => match[1]), ['refs/heads/main']);
    assert.match(job, /persist-credentials: false/);
    assert.doesNotMatch(job, /^ +(?:repository|allow-unsafe-pr-checkout):/m);
    assert.match(job, /BASE_SHA: \$\{\{ github.event.pull_request.base.sha }}/);
    assert.match(job, /git rev-parse HEAD\)" != "\$BASE_SHA"[\s\S]*?exit 1[\s\S]*?uses: \.\/\.github\/actions\/setup-node/);
  }
});

test('labels that select no Renovate route neither run a sync job nor cancel a pending one', () => {
  const { concurrency, jobs } = parseYaml(workflow('renovate_framework_sync'));
  const flat = (text) => text.replaceAll(/\s+/g, ' ');
  const relayLabel = "endsWith(github.event.label.name, '-version') || github.event.label.name == 'python-lock'";
  for (const name of ['synchronize', 'generate-apm']) {
    // Other events must still run, and the filter must not loosen the author and branch checks.
    assert.ok(flat(jobs[name].if).startsWith("github.event.pull_request.user.login == 'renovate[bot]' && "
      + 'github.event.pull_request.head.repo.full_name == github.repository && '
      + "startsWith(github.event.pull_request.head.ref, 'renovate/') && "
      + `(github.event.action != 'labeled' || ${relayLabel}) && `), name);
  }
  assert.equal(jobs['publish-apm'].needs, 'generate-apm');
  // A skipped run in the PR's group would cancel that PR's pending synchronization.
  assert.deepEqual({ ...concurrency, group: flat(concurrency.group) }, {
    group: 'framework-sync-${{ github.event.pull_request.number }}${{ '
      + `github.event.action == 'labeled' && !(${relayLabel}) && format('-unrelated-label-{0}', github.run_id) || '' }}`,
    'cancel-in-progress': false,
  });
  // The conditions above match labels by name, so every route label must fit them.
  const matches = (label) => label.endsWith('-version') || label === 'python-lock';
  for (const label of [...syncRoutes.map(([name]) => name), 'apm-version']) assert.ok(matches(label), label);
  for (const label of ['claude-review', 'codex-security']) assert.ok(!matches(label), label);
});

test('Renovate runs the full APM upgrade apart from the lockfile publication token', () => {
  const source = workflow('renovate_framework_sync');
  const [, generate, publish] = source.split(/^ {2}(?:generate-apm|publish-apm):\s*$/m);
  assert.match(generate, /user\.login == 'renovate\[bot]'[\s\S]*?head\.repo\.full_name == github\.repository[\s\S]*?contains\([^\n]+ 'apm-version'\)/);
  assert.match(generate, /prepare-apm[\s\S]*?APM_NO_SCRIPTS: '1'[\s\S]*?python scripts\/upgrade-apm\.py\r?\n/);
  assert.doesNotMatch(generate, /secrets\.|RENOVATE_SYNC_TOKEN/);
  assert.match(publish, /needs: generate-apm/);
  assert.match(publish, /APM_GENERATED_HEAD_SHA: \$\{\{ needs.generate-apm.outputs.head_sha }}[\s\S]*?prepare-apm/);
  assert.match(publish, /RENOVATE_SYNC_TOKEN: \$\{\{ secrets.RENOVATE_SYNC_TOKEN }}[\s\S]*?APM_GENERATED_LOCK: \$\{\{ needs.generate-apm.outputs.lockfile }}[\s\S]*?run: node scripts\/versions\/renovate-framework-sync.mjs publish/);
  assert.doesNotMatch(publish, /upgrade-apm\.py/);
});

test('Qodana routes scopes without dropping check names or weakening full analysis', () => {
  const source = workflow('qodana_code_quality');
  assert.match(source, /pull_request:\n {2}push:/);
  assert.match(source, /qodana:\n +needs: changes\n +if: always\(\) && !cancelled\(\)/);
  assert.match(source, /SCAN_ENABLED: \$\{\{ needs.changes.outputs\[matrix.name] }}/);
  assert.match(source, /name: Require valid scope selection\n +if: env.SCAN_ENABLED != 'true' && env.SCAN_ENABLED != 'false'\n +run: exit 1/);
  for (const name of ['services-java', 'orchestrator']) assert.ok(source.includes(`- name: ${name}`));
  for (const step of ['Checkout', 'Read Qodana CLI pin', 'Download Qodana CLI', 'Install Qodana CLI', 'Prepare Qodana arguments', 'Qodana Scan']) {
    assert.ok(source.includes(`- name: ${step}\n        if: env.SCAN_ENABLED == 'true'`), step);
  }
  assert.match(source, /if: always\(\) && !cancelled\(\) && env.SCAN_ENABLED == 'true'/);
  for (const key of ['primary-cache-key', 'additional-cache-key']) {
    const line = source.split('\n').find((line) => line.trimStart().startsWith(`${key}:`));
    for (const input of ['matrix.name', 'qodana.yaml', 'pom.xml', 'runner.arch']) assert.ok(line.includes(input));
    assert.ok(!line.includes('github.ref'), 'PRs must be able to restore matching main caches');
    // Per-commit keys saved ~1 GB per main push; editing comments must not discard caches.
    assert.ok(!line.includes('github.sha'), `${key} must not save a new cache per commit`);
    assert.ok(!line.includes('qodana_code_quality.yml'), `${key} must not hash the workflow file`);
  }
  const primary = source.split('\n').find((line) => line.trimStart().startsWith('primary-cache-key:'));
  assert.ok(primary.trimEnd().endsWith('-${{ steps.cache_bucket.outputs.week }}'), 'Qodana caches refresh weekly');
  assert.match(source, /- name: Select Qodana cache refresh bucket\n +if: env.SCAN_ENABLED == 'true'\n +id: cache_bucket\n +run: echo "week=\$\(date -u \+%G-W%V\)" >> "\$GITHUB_OUTPUT"\n/);
  assert.match(source, /cache-default-branch-only: true/);
  assert.match(source, /pr-mode: false/);
  // Only scope selection needs history; the full (non-PR-mode) scan uses one commit.
  const changes = source.split('\n  changes:\n')[1].split('\n  qodana:\n')[0];
  const scan = source.split('\n  qodana:\n')[1];
  assert.match(changes, /fetch-depth: 0\n/);
  assert.doesNotMatch(scan, /^ +fetch-depth:/m);
  assert.doesNotMatch(scan, /^ +pr-mode: true|^ +args: .*--diff-start/m, 'Incremental analysis needs history; restore fetch-depth: 0');
  assert.match(source, /env-vars-to-linter: QODANA_ONLY_DIRECTORY,JAVA_TOOL_OPTIONS/);
  assert.ok(workflow('workflow_quality').includes('scripts/scanners/qodana-scopes.test.mjs'));
});

test('merge-queue scope routing stays removed; the repository does not use a merge queue', () => {
  // Without a merge queue the routing always selected every check, while costing a
  // full-history checkout per job if a queue were enabled. Qodana's own PR scope
  // selection (scripts/scanners/qodana-scopes.mjs) is separate and retained.
  assert.equal(existsSync(join(root, '.github/actions/workflow-scope')), false);
  assert.equal(existsSync(join(root, 'scripts/ci/workflow-scope.mjs')), false);
  for (const file of readdirSync(join(root, '.github/workflows'))) {
    const text = workflow(basename(file, '.yml'));
    assert.doesNotMatch(text, /workflow-scope|steps\.scope\.outputs|needs\.quality\.outputs\.scope/, file);
    assert.doesNotMatch(text, /fetch-depth: \$\{\{ github\.event_name == 'merge_group'/, file);
  }
});

test('Java quality profile ownership stays with Java Coverage while CodeQL extracts symbols', () => {
  const coverage = workflow('java_coverage');
  assert.match(coverage, /run: mvn verify -B -q -Dcheckstyle.skip=true/);
  const codeql = workflow('codeql');
  assert.doesNotMatch(codeql, /-DskipTests verify/);
  assert.match(codeql, /\[\[ "\$mod_dir" != "utils\/orchestrator" ]] \|\| continue/);
  assert.match(codeql, /--argjson checked "\$modules_checked"/);
  const pom = readFileSync(new URL('../../utils/orchestrator/pom.xml', import.meta.url), 'utf8');
  assert.match(pom, /<id>quality<\/id>\s*<activation>\s*<activeByDefault>true<\/activeByDefault>/);
  assert.ok(!pom.includes('quality.profile.id'), 'Profile selection happens before property interpolation');
});

test('PMD downloads through the shared verifier with its version and digest cache key', () => {
  // Cache re-verification and no-redownload behavior are tested in download-verified.test.mjs.
  const pmd = workflow('pmd');
  const download = pmd.split('      - name: Download PMD\n')[1].split('\n      - name: ')[0];
  assert.match(download, /timeout-minutes: 6\n/);
  assert.match(download, /uses: \.\/\.github\/actions\/download-verified\n/);
  assert.match(download, /sha256: \$\{\{ steps\.pmd_pin\.outputs\.sha256 }}\n/);
  assert.match(download, /output: \$\{\{ runner\.temp }}\/pmd-download\/pmd\.zip\n/);
  assert.match(download, /max-time: '60'\n/);
  assert.match(download, /cache-key: pmd-\$\{\{ runner\.os }}-\$\{\{ runner\.arch }}-\$\{\{ steps\.pmd_pin\.outputs\.version }}-\$\{\{ steps\.pmd_pin\.outputs\.sha256 }}\n/);
  const install = pmd.split('      - name: Install PMD\n')[1].split('      - name: Run PMD\n')[0];
  assert.doesNotMatch(install, /curl|sha256|uses:/, 'Installation only extracts the verified archive');
  assertInOrder(pmd, ['      - name: Read PMD archive pin\n', '      - name: Download PMD\n'], 'PMD pin');
});

test('every pinned release download uses the shared verifier, never an inline installer', () => {
  const consumers = { codeql: 'Download CodeQL bundle', go_quality: 'Download golangci-lint', 'copilot-setup-steps': 'Download golangci-lint',
    qodana_code_quality: 'Download Qodana CLI', pmd: 'Download PMD' };
  for (const file of readdirSync(join(root, '.github/workflows'))) {
    const text = workflow(basename(file, '.yml'));
    assert.doesNotMatch(text, /sha256sum|\bcurl\b/, `${file} must download through .github/actions/download-verified`);
  }
  for (const [name, step] of Object.entries(consumers)) {
    const text = workflow(name);
    const block = text.split(`      - name: ${step}\n`)[1]?.split('\n      - name: ')[0];
    assert.ok(block, `${name}: ${step}`);
    assert.match(block, /uses: \.\/\.github\/actions\/download-verified\n/);
    assert.match(block, /^ {8}timeout-minutes: \d+\n/m);
    for (const trigger of text.split(/^ {2}(?:pull_request|push):\n/m).slice(1, 3)) {
      if (/^ {4}paths:/m.test(trigger)) assert.ok(trigger.includes("- '.github/actions/download-verified/**'"), `${name} trigger paths`);
    }
  }
  for (const [name, tool] of [['go_quality', 'golangci-lint'], ['copilot-setup-steps', 'golangci-lint'], ['qodana_code_quality', 'qodana']]) {
    const text = workflow(name);
    assert.ok(text.includes(`run: node scripts/ci/release-lock.mjs ${tool}\n`), `${name} reads its lock`);
    assert.doesNotMatch(text, /_SHA256: '[a-f0-9]{64}'|_VERSION: '\d/, `${name} pins live only in the lock file`);
  }
});

test('Renovate owns version PRs while Dependabot retains its separate security-update channel', () => {
  const dependabot = readFileSync(new URL('../../.github/dependabot.yml', import.meta.url), 'utf8');
  const ecosystems = dependabot.split('  - package-ecosystem:').slice(1);
  assert.ok(ecosystems.length > 0);
  for (const ecosystem of ecosystems) assert.match(ecosystem, /open-pull-requests-limit: 0/);
  assert.match(dependabot, /applies-to: security-updates/);
  const renovate = JSON.parse(readFileSync(new URL('../../renovate.json', import.meta.url), 'utf8'));
  assert.ok(!renovate.enabledManagers, 'Do not accidentally restrict ordinary manager discovery');
  assert.equal(renovate.vulnerabilityAlerts.enabled, true);
  assert.ok(renovate.packageRules.some((rule) => rule.groupName === 'CodeQL action' && rule.matchManagers.includes('github-actions')));
});

test('workflows with both trigger path lists keep them identical and in the same order', () => {
  // Duplicated lists are deliberate: zizmor's YAML-anchor support is beta and
  // reduces audit-span accuracy, so this guard replaces anchors (plan item 4.4).
  const triggerPaths = (text, trigger) => {
    const block = text.split(`\n  ${trigger}:\n`)[1]?.split(/\n {2}[a-z_]+:/)[0];
    const list = block?.split(/(?:^|\n) {4}paths:\n/)[1];
    if (!list) return null;
    // Order matters: GitHub evaluates path filters in order, so later negations can exclude earlier matches.
    return list.split('\n').filter((line) => line.startsWith("      - '"));
  };
  let compared = 0;
  for (const file of readdirSync(join(root, '.github/workflows'))) {
    const text = workflow(basename(file, '.yml'));
    assert.doesNotMatch(text, /&[a-z][\w-]*\n|: \*[a-z][\w-]*/, `${file} must not use YAML anchors`);
    const pull = triggerPaths(text, 'pull_request');
    const push = triggerPaths(text, 'push');
    if (!pull || !push) continue;
    compared += 1;
    assert.deepEqual(pull, push, `${file}: pull_request and push paths differ`);
  }
  assert.ok(compared >= 4, 'Expected the path-filtered workflows to be compared');
});

test('actions: read is granted only where a job reads Actions data in this public repository', () => {
  // upload-sarif needs it only in private repositories. Pages reads other runs'
  // artifacts; CodeQL analysis reads workflow metadata; Claude review's label
  // cleanup reads when its own run started. Re-add elsewhere only if the
  // repository becomes private.
  const allowed = new Set(['pages.yml', 'codeql.yml', 'claude_review.yml']);
  for (const file of readdirSync(join(root, '.github/workflows'))) {
    const grants = (workflow(basename(file, '.yml')).match(/^ {4,6}actions: read\b/gm) || []).length;
    if (allowed.has(file)) assert.equal(grants, 1, file);
    else assert.equal(grants, 0, `${file} must not request actions: read`);
  }
});

test('Dependency Review reads the dependency graph without checking out PR code', () => {
  const review = workflow('dependency-review');
  assert.doesNotMatch(review, /actions\/checkout@/);
  assert.doesNotMatch(review, /^\s+config-file:/m, 'A local config-file would require a checkout');
  assert.match(review, /uses: actions\/dependency-review-action@[a-f0-9]{40} # v\d+\.\d+\.\d+\n/);
});
