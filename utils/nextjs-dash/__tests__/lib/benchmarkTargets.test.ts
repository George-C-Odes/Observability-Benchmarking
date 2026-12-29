import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  availableUrls,
  BUILT_IN_GROUPS,
  describeTarget,
  QUICK_FILTER_ROWS,
  selectedUrls,
  TARGETS_FILE,
  toggleTargets,
  urlsMatching,
} from '@/lib/benchmarkTargets';
import { BENCHMARK_TARGETS } from '@/lib/serviceCatalog';

const CUSTOM = 'http://my-service:9999/hello';
const ALL = BENCHMARK_TARGETS.map(({ url }) => url);
const [first, second, third] = ALL;

afterEach(() => {
  vi.unstubAllGlobals();
});

const matching = (label: string) => {
  const filter = QUICK_FILTER_ROWS.flatMap(({ filters }) => filters).find((f) => f.label === label);
  if (!filter) throw new Error(`No filter ${label}`);
  return urlsMatching(filter);
};
const sorted = (urls: readonly string[]) => [...urls].sort();

describe('quick filters', () => {
  it.each([['Language'], ['Endpoint']])('cover every target exactly once by %s', (label) => {
    const row = QUICK_FILTER_ROWS.find((r) => r.label === label);
    expect(sorted(row?.filters.flatMap(urlsMatching) ?? [])).toEqual(sorted(ALL));
  });

  it('match by runtime, and leave out the services without one', () => {
    expect(matching('JVM').every((url) => url.includes('-jvm'))).toBe(true);
    expect(matching('Native').every((url) => url.includes('-native'))).toBe(true);
    expect(matching('CPython')).toEqual(matching('Python'));
    const runtimes = ['JVM', 'Native', 'CPython', 'Go'].flatMap(matching);
    expect(sorted(runtimes)).toEqual(sorted(ALL));
  });

  it('match by framework, without one for Go', () => {
    const labels = QUICK_FILTER_ROWS.find((r) => r.label === 'Framework')?.filters.map(
      (f) => f.label,
    );
    expect(labels).toContain('Quarkus');
    expect(labels).not.toContain('Go');
    expect(matching('Quarkus').length).toBeGreaterThan(0);
    expect(matching('Quarkus').every((url) => url.includes('quarkus'))).toBe(true);
  });
});

describe('groups', () => {
  it('hold every target once, also in their subgroups', () => {
    expect(sorted(BUILT_IN_GROUPS.flatMap(({ urls }) => urls))).toEqual(sorted(ALL));
    for (const { urls, subgroups } of BUILT_IN_GROUPS) {
      if (subgroups) expect(sorted(subgroups.flatMap((s) => s.urls))).toEqual(sorted(urls));
    }
  });
});

describe('describeTarget', () => {
  it('shortens built-in targets, and shows others in full', () => {
    const { service, endpoint, group } = BENCHMARK_TARGETS[0];
    expect(describeTarget(first)).toEqual({
      label: `${service} / ${endpoint}`,
      badgeHex: group.badgeColor,
    });
    expect(describeTarget(CUSTOM)).toEqual({ label: CUSTOM });
  });
});

describe('selection', () => {
  const select = (...urls: string[]) => ({ selected: new Set(urls), customUrls: [CUSTOM] });

  it('lists built-in targets first, whatever the order of selection', () => {
    expect(availableUrls(select())).toEqual([...ALL, CUSTOM]);
    expect(selectedUrls(select(CUSTOM, second, first))).toEqual([first, second, CUSTOM]);
  });

  it('switches targets on unless all of them are on, and leaves the others', () => {
    const some = select(first, third);
    const on = toggleTargets(some, [first, second]);
    expect(selectedUrls(on)).toEqual([first, second, third]);
    expect(selectedUrls(toggleTargets(on, [first, second]))).toEqual([third]);
    expect(selectedUrls(some)).toEqual([first, third]);
  });
});

describe('TARGETS_FILE', () => {
  it('selects what is in the file, and keeps unknown targets once', () => {
    const draft = TARGETS_FILE.toDraft([CUSTOM, first, CUSTOM]);
    expect(draft.customUrls).toEqual([CUSTOM]);
    expect(selectedUrls(draft)).toEqual([first, CUSTOM]);
  });

  it('reads the file, and sends its version back when saving', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ urls: [first], version: 'v1' }))
      .mockResolvedValueOnce(Response.json({ version: 'v2' }));
    vi.stubGlobal('fetch', request);

    const file = await TARGETS_FILE.read();
    expect(file).toEqual({ data: [first], version: 'v1' });
    await expect(TARGETS_FILE.write(file)).resolves.toMatchObject({ version: 'v2' });
    expect(JSON.parse(String(request.mock.calls[1][1]?.body))).toEqual({
      urls: [first],
      version: 'v1',
    });
  });
});
