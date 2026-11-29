// compose/obs.yml is the single source for the documented observability stack
// versions. Renovate updates the image tags there; docs read them.
export const observabilityCompose = 'compose/obs.yml';

// Template key -> Docker Hub repository pinned in compose/obs.yml.
export const observabilityImages = Object.freeze([
  ['GRAFANA_VERSION', 'grafana/grafana'],
  ['LOKI_VERSION', 'grafana/loki'],
  ['TEMPO_VERSION', 'grafana/tempo'],
  ['MIMIR_VERSION', 'grafana/mimir'],
  ['PYROSCOPE_VERSION', 'grafana/pyroscope'],
  ['ALLOY_VERSION', 'grafana/alloy'],
]);

export const observabilityVersionKeys = Object.freeze(observabilityImages.map(([key]) => key));
export const observabilityPackageNames = Object.freeze(observabilityImages.map(([, image]) => image));

// A literal pattern for each stable X.Y.Z tag (Alloy publishes a "v" prefix) with an
// optional digest pin. Callers select their image by the captured repository name, so
// no caller value ever becomes part of a regular expression.
const imagePinPattern = /^ {4}image: (grafana\/(?:grafana|loki|tempo|mimir|pyroscope|alloy)):(v?)(\d+\.\d+\.\d+)(@sha256:[a-f0-9]{64})?\r?$/gm;

function readImagePin(content, image) {
  const matches = [...content.matchAll(imagePinPattern)].filter((match) => match[1] === image);
  if (matches.length !== 1 || content.split(`image: ${image}:`).length !== 2) {
    throw new Error(`Expected one stable ${image}:<X.Y.Z> image in ${observabilityCompose}`);
  }
  const [{ 0: line, 2: prefix, 3: version, 4: digest = '', index }] = matches;
  return { line: line.replace(/\r$/, ''), prefix, version, digest, index };
}

export function readObservabilityVersions(content) {
  return Object.fromEntries(observabilityImages.map(([key, image]) => [key, readImagePin(content, image).version]));
}

function maskObservabilityPins(content) {
  let masked = content;
  for (const [, image] of observabilityImages) {
    const { line, prefix, index } = readImagePin(masked, image);
    masked = masked.slice(0, index) + `    image: ${image}:${prefix}<version><digest>` + masked.slice(index + line.length);
  }
  return masked;
}

// Returns the template keys whose documented version changed; digest-only refreshes return [].
export function validateObservabilityChange(base, head) {
  if (maskObservabilityPins(base) !== maskObservabilityPins(head)) {
    throw new Error(`Renovate may change only observability image versions and digests in ${observabilityCompose}`);
  }
  const before = readObservabilityVersions(base);
  const after = readObservabilityVersions(head);
  return observabilityVersionKeys.filter((key) => before[key] !== after[key]);
}

export function observabilityTemplateVariables(keys, readSource) {
  if (!observabilityVersionKeys.some((key) => keys.has(key))) return {};
  return readObservabilityVersions(readSource(observabilityCompose));
}
