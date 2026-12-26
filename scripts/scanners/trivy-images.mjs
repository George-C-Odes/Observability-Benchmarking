import { appendFileSync, lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Fixed location below the workspace, shared with .github/actions/trivy.
export const REPORT_DIRECTORY = 'trivy-results';
const LIST_FILE = 'images.txt';
const SARIF_FILE = 'trivy.sarif';
const COMPOSE_FILE = 'compose/obs.yml';
const DOCKERFILE_ROOTS = ['services', 'utils'];
const SKIPPED_DIRECTORIES = new Set(['node_modules', 'target', 'vendor', 'build', 'dist', '.next', '.venv', 'venv']);
// Stages that are not a final image but whose files ship in one.
export const SHIPPED_STAGES = [{ file: 'utils/orchestrator/Dockerfile', stage: 'docker_cli' }];
const CRITICAL_LIMIT = 25;
const severities = {
  CRITICAL: { rank: 0, level: 'error', score: '9.5' },
  HIGH: { rank: 1, level: 'warning', score: '8.0' },
};

function lines(source) {
  return source.split('\n').map((line) => line.trim());
}

function expandAll(value, args) {
  return value.replace(/\$\{(\w+)\}|\$(\w+)/g, (reference, braced, plain) => args.get(braced ?? plain) ?? reference);
}

function expand(value, args) {
  const result = expandAll(value, args);
  if (result.includes('$')) throw new Error(`cannot resolve image ${value}`);
  return result;
}

// One ARG instruction can set several arguments. A form this reader does not
// support, such as a value with spaces, clears the argument: using it then fails
// instead of falling back to an earlier default.
function assignGlobals(args, assignments) {
  for (const assignment of assignments) {
    const [, name, quoted, plain] = /^(\w+)=(?:"([^"'\\]*)"|([^"'\\]*))$/.exec(assignment) ?? [];
    if (name) args.set(name, expandAll(quoted ?? plain, args));
    else args.delete(assignment.split('=')[0]);
  }
}

// Build stages with their base image, from the global ARG defaults. This reads
// line by line; dockerfile-policy.test.mjs requires every result to equal the
// base BuildKit resolves, so a form this misreads fails there.
export function parseStages(source) {
  const args = new Map();
  const stages = [];
  for (const [index, line] of lines(source).entries()) {
    const [instruction, ...tokens] = line.split(/\s+/);
    if (/^FROM$/i.test(instruction)) {
      const [image, as, name] = tokens.filter((token) => !token.startsWith('--'));
      stages.push({ base: expand(image, args), name: /^AS$/i.test(as ?? '') ? name.toLowerCase() : '', line: index + 1 });
    } else if (/^ARG$/i.test(instruction) && stages.length === 0) {
      assignGlobals(args, tokens);
    }
  }
  return stages;
}

// Follow a stage to the external image it starts from; scratch has none.
function externalBase(stages, stage) {
  let current = stage;
  for (;;) {
    const position = stages.indexOf(current);
    const parent = stages.slice(0, position).findLast(({ name }) => name && name === current.base.toLowerCase());
    if (!parent) return current.base === 'scratch' ? undefined : current;
    current = parent;
  }
}

// The images one Dockerfile's final image is made from: the final stage's base,
// then those of its shipped stages. A scratch base has none.
export function dockerfileImages(source, file) {
  const stages = parseStages(source);
  if (stages.length === 0) throw new Error(`${file}: no FROM instruction`);
  const shipped = SHIPPED_STAGES.filter((entry) => entry.file === file).map((entry) => {
    const stage = stages.find(({ name }) => name === entry.stage);
    if (!stage) throw new Error(`${file}: stage ${entry.stage} no longer exists; update SHIPPED_STAGES`);
    return stage;
  });
  return [stages.at(-1), ...shipped].map((stage) => externalBase(stages, stage)).filter(Boolean)
    .map(({ base, line }) => ({ image: base, file, line }));
}

function isDockerfile(name) {
  return name === 'Dockerfile' || name.startsWith('Dockerfile.') || name.endsWith('.Dockerfile');
}

// Directory entries for symbolic links are neither files nor directories, so links are not followed.
function findDockerfiles(root, directory) {
  return readdirSync(path.join(root, directory), { withFileTypes: true }).flatMap((entry) => {
    const child = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return SKIPPED_DIRECTORIES.has(entry.name) ? [] : findDockerfiles(root, child);
    return entry.isFile() && isDockerfile(entry.name) ? [child] : [];
  });
}

function composeImages(root) {
  return lines(readFileSync(path.join(root, COMPOSE_FILE), 'utf8')).flatMap((line, index) => {
    if (!line.startsWith('image:')) return [];
    return [{ image: line.slice('image:'.length).trim().split(/\s/)[0], file: COMPOSE_FILE, line: index + 1 }];
  });
}

// The observability stack and every image our own runtime images start from,
// once each, located at the line where it is first named.
export function collectImages(root) {
  const dockerfiles = DOCKERFILE_ROOTS.flatMap((directory) => findDockerfiles(root, directory))
    .toSorted((a, b) => a.localeCompare(b));
  const found = [...composeImages(root), ...dockerfiles.flatMap((file) => dockerfileImages(readFileSync(path.join(root, file), 'utf8'), file))];
  const unique = [...new Map(found.toReversed().map((entry) => [entry.image, entry])).values()].reverse();
  if (unique.length === 0) throw new Error('No container images found');
  if (unique.length > 99) throw new Error('More than 99 images; widen the image IDs');
  return unique.map((entry, index) => ({ id: String(index + 1).padStart(2, '0'), ...entry }));
}

function safeUrl(value) {
  return typeof value === 'string' && /^https:\/\/[\w./#?=&%-]+$/.test(value) ? value : undefined;
}

// One finding per vulnerability and image: distributions split one source
// package into many, which would otherwise repeat the same advisory.
function groupVulnerabilities(vulnerabilities) {
  const groups = new Map();
  for (const item of vulnerabilities) {
    const { VulnerabilityID: id, Severity: severity, PkgName: name, InstalledVersion: installed, FixedVersion: fixed } = item;
    if (![id, name, installed, fixed].every((value) => typeof value === 'string' && value) || !Object.hasOwn(severities, severity)) {
      throw new Error('a vulnerability entry is incomplete');
    }
    const group = groups.get(id) ?? { id, severity, title: item.Title || id, url: safeUrl(item.PrimaryURL), packages: new Set() };
    if (severities[severity].rank < severities[group.severity].rank) group.severity = severity;
    group.packages.add(`${name} ${installed} (fixed in ${fixed})`);
    groups.set(id, group);
  }
  return [...groups.values()].map((group) => ({ ...group, packages: [...group.packages] }))
    .toSorted((a, b) => severities[a.severity].rank - severities[b.severity].rank || a.id.localeCompare(b.id));
}

// A vulnerability scan returns package results only; Vulnerabilities is absent
// when a result has none.
function isPackageResult(result) {
  return typeof result?.Target === 'string' && ['os-pkgs', 'lang-pkgs'].includes(result.Class)
    && (result.Vulnerabilities === undefined || Array.isArray(result.Vulnerabilities));
}

// Trivy lists what it recognized under Results, with or without findings. No
// results means it inventoried nothing, which is not a clean image.
export function parseReport(report, image) {
  if (report?.SchemaVersion !== 2 || report.ArtifactName !== image) throw new Error('not a Trivy report for this image');
  if (!Array.isArray(report.Results) || report.Results.length === 0) throw new Error('Trivy recognized no packages');
  if (!report.Results.every(isPackageResult)) throw new Error('a result entry is malformed');
  return groupVulnerabilities(report.Results.flatMap((result) => result.Vulnerabilities ?? []));
}

function readRegularFile(file) {
  if (!lstatSync(file).isFile()) throw new Error('not a regular file');
  return readFileSync(file, 'utf8');
}

function loadResult(directory, entry) {
  try {
    return { ...entry, findings: parseReport(JSON.parse(readRegularFile(path.join(directory, `${entry.id}.json`))), entry.image) };
  } catch (error) {
    return { ...entry, findings: [], error: error.code === 'ENOENT' ? 'no report was written' : error.message };
  }
}

export function toSarif(results) {
  const rules = new Map();
  for (const finding of results.flatMap((result) => result.findings)) {
    const known = rules.get(finding.id);
    if (known && severities[known.severity].rank <= severities[finding.severity].rank) continue;
    rules.set(finding.id, finding);
  }
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: { driver: { name: 'Trivy', informationUri: 'https://trivy.dev', rules: [...rules.values()].map((rule) => ({
        id: rule.id,
        shortDescription: { text: rule.title },
        ...(rule.url && { helpUri: rule.url }),
        help: { text: `${rule.title}\n${rule.url ?? ''}\nUpdate the image to a release that contains the fixed packages.` },
        properties: { tags: ['security', 'vulnerability', 'container'], 'security-severity': severities[rule.severity].score },
      })) } },
      results: results.flatMap(({ image, file, line, findings }) => findings.map((finding) => ({
        ruleId: finding.id,
        level: severities[finding.severity].level,
        message: { text: `${image} contains ${finding.packages.join(', ')}. ${finding.title}` },
        locations: [{ physicalLocation: { artifactLocation: { uri: file }, region: { startLine: line } } }],
      }))),
    }],
  };
}

function cell(value) {
  return String(value).slice(0, 300).replace(/[\r\n&<>|`*_[\]\\]/g, (character) => `&#${character.codePointAt(0)};`);
}

const count = (findings, severity) => findings.filter((finding) => finding.severity === severity).length;
const shortName = (image) => image.split('@')[0];

function imageRow(result) {
  const counts = result.error ? `**not scanned:** ${cell(result.error)} | ` : `${count(result.findings, 'CRITICAL')} | ${count(result.findings, 'HIGH')}`;
  return `| ${cell(shortName(result.image))} | ${cell(`${result.file}:${result.line}`)} | ${counts} |`;
}

export function renderSummary(results) {
  const critical = results.flatMap(({ image, findings }) => findings
    .filter(({ severity }) => severity === 'CRITICAL').map((finding) => ({ image, ...finding })));
  const rows = ['### Trivy image findings', '',
    'Fixable high and critical vulnerabilities, counted once per image. These are package matches, not proven exploits.', '',
    '| Image | Defined in | Critical | High |', '| --- | --- | ---: | ---: |', ...results.map(imageRow)];
  if (critical.length > 0) {
    rows.push('', `#### Critical (up to ${CRITICAL_LIMIT})`, '', '| Image | Vulnerability | Packages |', '| --- | --- | --- |',
      ...critical.slice(0, CRITICAL_LIMIT).map((item) => `| ${cell(shortName(item.image))} | ${cell(item.id)} | ${cell(item.packages.join(', '))} |`));
  }
  rows.push('', 'All packages and fixed versions: **trivy-results** artifact, and on `main` **Security → Code scanning** (category `trivy-images`).', '');
  return `${rows.join('\n')}\n`;
}

// Findings warn; only an image without a trustworthy report fails the step.
export function renderAnnotations(results) {
  const failed = results.filter((result) => result.error)
    .map(({ image, error }) => `::error title=Trivy scan incomplete::${shortName(image)}: ${error.replace(/[\r\n%]/g, ' ')}\n`);
  const findings = results.flatMap((result) => result.findings);
  if (findings.length === 0) return failed.join('');
  const images = results.filter((result) => result.findings.length > 0).length;
  return `${failed.join('')}::warning title=Trivy image findings::${count(findings, 'CRITICAL')} critical and ${count(findings, 'HIGH')} high fixable vulnerabilities in ${images} images; see the job summary.\n`;
}

function reportDirectory(root) {
  const directory = path.join(root, REPORT_DIRECTORY);
  if (!lstatSync(directory).isDirectory()) throw new Error(`${REPORT_DIRECTORY} is not a regular directory`);
  return directory;
}

export function runList(root) {
  const images = collectImages(root);
  writeFileSync(path.join(reportDirectory(root), LIST_FILE), images.map(({ id, image }) => `${id} ${image}\n`).join(''), { flag: 'wx' });
  return images;
}

export function runReport(root, { summaryPath = process.env.GITHUB_STEP_SUMMARY, stdout = process.stdout } = {}) {
  const directory = reportDirectory(root);
  // Derived again from the checkout, so the scanner cannot shorten the list.
  const results = collectImages(root).map((entry) => loadResult(directory, entry));
  // 'wx' refuses an existing path, including a link left by the scanner.
  writeFileSync(path.join(directory, SARIF_FILE), `${JSON.stringify(toSarif(results), null, 2)}\n`, { flag: 'wx' });
  if (summaryPath) appendFileSync(summaryPath, renderSummary(results));
  stdout.write(renderAnnotations(results));
  return results.some((result) => result.error) ? 2 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    if (process.argv[2] === 'list') console.log(`Listed ${runList(process.cwd()).length} images.`);
    else if (process.argv[2] === 'report') process.exitCode = runReport(process.cwd());
    else throw new Error('Usage: trivy-images.mjs <list|report>');
  } catch (error) {
    console.error(`::error title=Trivy images::${error.message.replace(/[\r\n%]/g, ' ')}`);
    process.exitCode = 2;
  }
}
