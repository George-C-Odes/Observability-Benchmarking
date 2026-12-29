import { globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { getContrastRatio, lighten } from '@mui/material/styles';
import { createCustomTheme } from '@/app/theme';
import { themeOptions, type ThemeOption } from '@/lib/themeOptions';

// ── themeOptions catalogue ────────────────────────────────────────────

describe('themeOptions', () => {
  it('contains at least one dark and one light theme', () => {
    expect(themeOptions.some((t) => t.mode === 'dark')).toBe(true);
    expect(themeOptions.some((t) => t.mode === 'light')).toBe(true);
  });

  it('has unique ids', () => {
    const ids = themeOptions.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('each entry has the required fields', () => {
    for (const t of themeOptions) {
      expect(t.id).toBeTruthy();
      expect(t.name).toBeTruthy();
      expect(['dark', 'light']).toContain(t.mode);
      expect(t.primary).toMatch(/^#[0-9a-fA-F]{6}$/);
      expect(t.secondary).toMatch(/^#[0-9a-fA-F]{6}$/);
    }
  });

  it('lists "dark" as the first entry', () => {
    expect(themeOptions[0].id).toBe('dark');
  });
});

// ── createCustomTheme ─────────────────────────────────────────────────

describe('createCustomTheme', () => {
  it('creates a dark theme for id "dark"', () => {
    const theme = createCustomTheme('dark');
    expect(theme.palette.mode).toBe('dark');
  });

  it('creates a light theme for id "light"', () => {
    const theme = createCustomTheme('light');
    expect(theme.palette.mode).toBe('light');
  });

  it('applies the specified primary and secondary colours', () => {
    const theme = createCustomTheme('cyberpunk');
    const option = themeOptions.find((t) => t.id === 'cyberpunk') as ThemeOption;
    expect(theme.palette.primary.main).toBe(option.primary);
    expect(theme.palette.secondary.main).toBe(option.secondary);
  });

  it('uses the custom background when the theme provides one', () => {
    const option = themeOptions.find((t) => t.id === 'cyberpunk') as ThemeOption;
    const theme = createCustomTheme('cyberpunk');
    expect(theme.palette.background.default).toBe(option.background!.default);
    expect(theme.palette.background.paper).toBe(option.background!.paper);
  });

  it('falls back to default backgrounds for themes without explicit background', () => {
    const dark = createCustomTheme('dark');
    expect(dark.palette.background.default).toBe('#0a1929');
    expect(dark.palette.background.paper).toBe('#132f4c');

    const light = createCustomTheme('light');
    expect(light.palette.background.default).toBe('#ffffff');
    expect(light.palette.background.paper).toBe('#f5f5f5');
  });

  it('falls back to the first theme for an unknown id', () => {
    const fallback = createCustomTheme('nonexistent-id');
    const first = createCustomTheme(themeOptions[0].id);
    expect(fallback.palette.mode).toBe(first.palette.mode);
    expect(fallback.palette.primary.main).toBe(first.palette.primary.main);
  });

  it('sets dark hover shadow for dark themes and light shadow for light themes', () => {
    const darkTheme = createCustomTheme('cyberpunk');
    const darkHover = (
      darkTheme.components?.MuiCard?.styleOverrides?.root as Record<string, unknown>
    )?.['&:hover'] as Record<string, string>;
    expect(darkHover.boxShadow).toContain('0.4');

    const lightTheme = createCustomTheme('light');
    const lightHover = (
      lightTheme.components?.MuiCard?.styleOverrides?.root as Record<string, unknown>
    )?.['&:hover'] as Record<string, string>;
    expect(lightHover.boxShadow).toContain('0.15');
  });
});

it('never passes an sx color path to the color prop, which ignores it', () => {
  // Typography wants "textSecondary" there. "text.secondary" is silently shown as normal text.
  const files = globSync('app/**/*.tsx');
  expect(files.length).toBeGreaterThan(20);
  const wrong = files.filter((file) => /\bcolor="text\./.test(readFileSync(file, 'utf8')));
  expect(wrong).toEqual([]);
});

describe('motion', () => {
  const REDUCIBLE = '@media (prefers-reduced-motion: no-preference)';

  /** Collects the paths of all transforms that also apply with reduced motion. */
  function unconditionalTransforms(styles: unknown, path = ''): string[] {
    if (!styles || typeof styles !== 'object') return [];
    return Object.entries(styles).flatMap(([key, value]) => {
      if (key === REDUCIBLE) return [];
      if (key === 'transform') return [path];
      return unconditionalTransforms(value, `${path}/${key}`);
    });
  }

  it('moves nothing for users who ask for reduced motion', () => {
    const theme = createCustomTheme('dark');
    expect(unconditionalTransforms(theme.components)).toEqual([]);
    expect(JSON.stringify(theme.components)).toContain(REDUCIBLE);
    expect(theme.motion.reducedMotion).toBe('system');
  });
});

// ── contrast ──────────────────────────────────────────────────────────

describe.each(themeOptions.map(({ id }) => id))('contrast of the %s theme', (id) => {
  const MIN_CONTRAST = 4.5;
  const { palette } = createCustomTheme(id);
  const colors = [
    palette.primary,
    palette.secondary,
    palette.error,
    palette.warning,
    palette.info,
    palette.success,
  ];
  const { paper, default: page } = palette.background;
  // In dark mode MUI lightens the panel around the tabs by 8.2%.
  const surfaces = [page, paper, palette.mode === 'dark' ? lighten(paper, 0.082) : paper];

  it('is enough for text on filled buttons, chips and the app bar, also when hovered', () => {
    for (const { main, dark, contrastText } of colors) {
      expect(getContrastRatio(contrastText, main), main).toBeGreaterThanOrEqual(MIN_CONTRAST);
      expect(getContrastRatio(contrastText, dark), dark).toBeGreaterThanOrEqual(MIN_CONTRAST);
    }
  });

  it('is enough for colored text on every surface', () => {
    for (const surface of surfaces) {
      for (const { text } of colors) {
        expect(getContrastRatio(text, surface), `${text} on ${surface}`).toBeGreaterThanOrEqual(
          MIN_CONTRAST,
        );
      }
    }
  });
});
