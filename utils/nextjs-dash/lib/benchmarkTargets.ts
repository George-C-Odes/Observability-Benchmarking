import type { EditableFile } from './editableFile';
import { fetchJson } from './fetchJson';
import {
  BENCHMARK_TARGETS,
  type BenchmarkLanguage,
  type BenchmarkTarget,
  type HelloEndpoint,
} from './serviceCatalog';

/** All built-in targets. */
const BUILT_IN_URLS: readonly string[] = BENCHMARK_TARGETS.map(({ url }) => url);

/** Badge colors of the languages, from the root README.template.md like those of the frameworks. */
const LANGUAGE_COLORS = { java: '#ED8B00', go: '#38BDF8', python: '#2F5D8C' } as const;

export type ThemeColor = 'primary' | 'info' | 'warning';

/** Switches several targets on or off at once. */
export type QuickFilter = {
  label: string;
  match: (target: BenchmarkTarget) => boolean;
  /** Used only without a `badgeHex`. */
  color?: ThemeColor;
  /** The exact color of the README badge. */
  badgeHex?: string;
};

/** Targets that are shown together, with the Java ones split into JVM and Native. */
export type TargetGroup = {
  label: string;
  urls: readonly string[];
  subgroups?: readonly { label: string; urls: readonly string[] }[];
};

const byLanguage =
  (language: BenchmarkLanguage) =>
  ({ group }: BenchmarkTarget) =>
    group.language === language;

const byEndpoint =
  (endpoint: HelloEndpoint) =>
  (target: BenchmarkTarget): boolean =>
    target.endpoint === endpoint;

const isJvm = ({ service }: BenchmarkTarget) => service.includes('-jvm');
const isNative = ({ service }: BenchmarkTarget) => service.includes('-native');

const FRAMEWORKS = [...new Set(BENCHMARK_TARGETS.map(({ group }) => group))];

export const QUICK_FILTER_ROWS: readonly { label: string; filters: readonly QuickFilter[] }[] = [
  {
    label: 'Language',
    filters: [
      { label: 'Java', match: byLanguage('java'), badgeHex: LANGUAGE_COLORS.java },
      { label: 'Go', match: byLanguage('go'), badgeHex: LANGUAGE_COLORS.go },
      { label: 'Python', match: byLanguage('python'), badgeHex: LANGUAGE_COLORS.python },
    ],
  },
  {
    label: 'Framework',
    // The Go service uses no framework.
    filters: FRAMEWORKS.filter(({ language }) => language !== 'go').map((framework) => ({
      label: framework.label,
      match: ({ group }: BenchmarkTarget) => group === framework,
      badgeHex: framework.badgeColor,
    })),
  },
  {
    label: 'Runtime',
    filters: [
      { label: 'JVM', match: isJvm, color: 'info' },
      { label: 'Native', match: isNative, color: 'warning' },
      { label: 'CPython', match: byLanguage('python'), badgeHex: LANGUAGE_COLORS.python },
    ],
  },
  {
    label: 'Endpoint',
    filters: [
      { label: 'Platform', match: byEndpoint('platform'), color: 'info' },
      { label: 'Virtual', match: byEndpoint('virtual'), color: 'info' },
      { label: 'Reactive', match: byEndpoint('reactive'), color: 'info' },
    ],
  },
];

export const urlsMatching = ({ match }: QuickFilter): string[] =>
  BENCHMARK_TARGETS.filter(match).map(({ url }) => url);

export const BUILT_IN_GROUPS: readonly TargetGroup[] = FRAMEWORKS.map((framework) => {
  const targets = BENCHMARK_TARGETS.filter(({ group }) => group === framework);
  const subgroups = [
    { label: 'JVM', urls: targets.filter(isJvm).map(({ url }) => url) },
    { label: 'Native', urls: targets.filter(isNative).map(({ url }) => url) },
  ].filter(({ urls }) => urls.length > 0);
  return {
    label: framework.label,
    urls: targets.map(({ url }) => url),
    ...(subgroups.length > 0 && { subgroups }),
  };
});

/** Splits a built-in target into its label, "service / endpoint", and its README badge color. */
export function describeTarget(url: string): { label: string; badgeHex?: string } {
  const target = BENCHMARK_TARGETS.find((candidate) => candidate.url === url);
  // Short labels are only unique among the built-in targets.
  if (!target) return { label: url };
  return { label: `${target.service} / ${target.endpoint}`, badgeHex: target.group.badgeColor };
}

export type TargetSelection = {
  selected: ReadonlySet<string>;
  /**
   * Targets that were in the file when it was loaded, but are not built in. They were added by
   * hand. A deselected one stays available after saving, until the next reload.
   */
  customUrls: readonly string[];
};

/** Built-in targets in their canonical order, then custom ones in file order. */
export const availableUrls = ({ customUrls }: TargetSelection): string[] => [
  ...BUILT_IN_URLS,
  ...customUrls,
];

export const selectedUrls = (selection: TargetSelection): string[] =>
  availableUrls(selection).filter((url) => selection.selected.has(url));

/** Switches the targets off if all of them are on, and on otherwise. */
export function toggleTargets(
  selection: TargetSelection,
  urls: readonly string[],
): TargetSelection {
  const selected = new Set(selection.selected);
  const allOn = urls.every((url) => selected.has(url));
  for (const url of urls) {
    if (allOn) selected.delete(url);
    else selected.add(url);
  }
  return { ...selection, selected };
}

export const TARGETS_FILE: EditableFile<string[], TargetSelection> = {
  name: 'benchmark targets',
  async read() {
    const { urls, version } = await fetchJson<{ urls?: string[]; version?: string }>(
      '/api/benchmark-targets',
    );
    return { data: urls ?? [], version };
  },
  write: ({ data, version }) =>
    fetchJson('/api/benchmark-targets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls: data, version }),
    }),
  toDraft: (urls) => ({
    selected: new Set(urls),
    customUrls: [...new Set(urls)].filter((url) => !BUILT_IN_URLS.includes(url)),
  }),
};
