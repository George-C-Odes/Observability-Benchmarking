import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyEnvVariables, ENV_FILE, HIDDEN_VALUE, parseEnvContent } from '@/lib/envFile';

const FILE = [
  '# FYI: read-only',
  'NAME: obs',
  '',
  '# lost by the empty line',
  '',
  '  URL :  http://host:8080  ',
  'not a variable',
  'EMPTY:',
  '#OLD: 1',
].join('\n');

describe('parseEnvContent', () => {
  it('reads the variables with the comment above each', () => {
    expect(parseEnvContent(FILE)).toEqual([
      { key: 'NAME', value: 'obs', comment: 'FYI: read-only', line: 1 },
      { key: 'URL', value: 'http://host:8080', comment: '', line: 5 },
      { key: 'EMPTY', value: '', comment: '', line: 7 },
    ]);
  });
});

describe('applyEnvVariables', () => {
  const edit = (content: string, changes: Record<string, string>) =>
    applyEnvVariables(
      content,
      parseEnvContent(content).map((v) => ({ ...v, value: changes[v.key] ?? v.value })),
    );

  it.each([FILE, FILE.replaceAll('\n', '\r\n')])('changes nothing without an edit', (content) => {
    expect(edit(content, {})).toBe(content);
  });

  it('changes only the edited line, and keeps its line ending', () => {
    const windows = FILE.replaceAll('\n', '\r\n');
    expect(edit(windows, { NAME: 'new' })).toBe(windows.replace('NAME: obs', 'NAME: new'));
  });

  it('tells variables with the same name apart', () => {
    const variables = parseEnvContent('A: 1\nA: 2');
    variables[1].value = '3';
    expect(applyEnvVariables('A: 1\nA: 2', variables)).toBe('A: 1\nA: 3');
  });
});

describe('ENV_FILE', () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (body: unknown) => {
    const fetch = vi.fn().mockResolvedValue(Response.json(body));
    vi.stubGlobal('fetch', fetch);
    return fetch;
  };

  // The forms that the orchestrator hides, see `ApplicationServicesTest`.
  it.each([
    'ORCH_API_KEY',
    '  export ORCH_API_KEY ',
    'export\tORCH_API_KEY',
    '\uFEFFORCH_API_KEY',
    '\u000BORCH_API_KEY',
    '\fORCH_API_KEY',
    '\u0085ORCH_API_KEY',
    '\u00A0ORCH_API_KEY\u00A0',
    'export\u0085ORCH_API_KEY\u0085',
  ])('hides a saved key that is written as %j', (name) => {
    const content = `${name}: secret\nRATE: 1`;
    const held = ENV_FILE.afterSave?.(content, parseEnvContent(content));
    expect(held?.data).not.toContain('secret');
    expect(held?.data).toContain(`: ${HIDDEN_VALUE}\nRATE: 1`);
    expect(held?.draft.map(({ value }) => value)).toEqual([HIDDEN_VALUE, '1']);
  });

  it.each(['OLD_ORCH_API_KEY', 'ORCH_API_KEY_FILE', 'exportORCH_API_KEY'])(
    'does not hide the value of %s',
    (name) => {
      const content = `${name}: value`;
      const draft = parseEnvContent(content);
      expect(ENV_FILE.afterSave?.(content, draft)).toEqual({ data: content, draft });
    },
  );

  it('reads the content with its version', async () => {
    answer({ content: FILE, version: 'v1' });
    await expect(ENV_FILE.read()).resolves.toEqual({ data: FILE, version: 'v1' });
  });

  it.each([{}, { content: null }, { content: 5 }])('reads %j as an empty file', async (body) => {
    answer(body);
    await expect(ENV_FILE.read()).resolves.toMatchObject({ data: '' });
  });

  it('sends the version it was loaded with, so that the server can detect a conflict', async () => {
    const fetch = answer({ version: 'v2' });
    await expect(ENV_FILE.write({ data: 'A: 1', version: 'v1' })).resolves.toEqual({
      version: 'v2',
    });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('/api/env');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ content: 'A: 1', version: 'v1' });
  });
});
