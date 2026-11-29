import { runInNewContext } from 'node:vm';
import type { ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import { PreHydrationScript } from '@/app/components/PreHydrationScript';
import { themeOptions } from '@/app/themeOptions';

type ScriptElement = ReactElement<{
  id: string;
  strategy: string;
  dangerouslySetInnerHTML: { __html: string };
}>;

function script(): ScriptElement {
  return PreHydrationScript() as ScriptElement;
}

/** Runs the inline script against an isolated document and storage, as the browser would before hydration. */
function restore(storage: Record<string, string> | 'throws') {
  const documentElement = { dataset: {} as Record<string, string>, style: { colorScheme: '' } };
  const localStorage = {
    getItem(key: string) {
      if (storage === 'throws') throw new Error('SecurityError: storage is disabled');
      return Object.hasOwn(storage, key) ? storage[key] : null;
    },
  };
  runInNewContext(
    script().props.dangerouslySetInnerHTML.__html,
    { localStorage, document: { documentElement } },
    {
      timeout: 1000,
    },
  );
  return documentElement;
}

describe('PreHydrationScript', () => {
  it('runs before hydration as a single inline script', () => {
    expect(script().props).toMatchObject({ id: 'pre-hydration', strategy: 'beforeInteractive' });
  });

  it.each(themeOptions.map(({ id, mode }) => [id, mode]))(
    'restores catalogue theme %s with its %s color scheme before first paint',
    (theme, mode) => {
      const root = restore({ dashboardTheme: theme });
      expect(root.dataset.dashboardTheme).toBe(theme);
      expect(root.style.colorScheme).toBe(mode);
    },
  );

  it('treats only the exact default light id as light, not ids that merely start with it', () => {
    expect(restore({ dashboardTheme: 'lightning' }).style.colorScheme).toBe('dark');
  });

  it('restores the saved tab, including tab 0', () => {
    expect(restore({ dashboardTab: '0' }).dataset.dashboardTab).toBe('0');
    expect(restore({ dashboardTab: '3' }).dataset.dashboardTab).toBe('3');
  });

  it('defaults to dark without writing theme or tab state when nothing is saved', () => {
    const root = restore({});
    expect(root.dataset).toEqual({});
    expect(root.style.colorScheme).toBe('dark');
  });

  it('never throws when storage is unavailable', () => {
    const root = restore('throws');
    expect(root.dataset).toEqual({});
  });
});
