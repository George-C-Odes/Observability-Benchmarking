import { getContrastRatio } from '@mui/material/styles';
import { describe, expect, it } from 'vitest';
import { readableAsText, textColorOn } from '@/app/contrast';

describe('textColorOn', () => {
  it.each([
    ['#000000', '#fff'],
    ['#1565c0', '#fff'],
    ['#ffeb3b', '#000'],
    ['#ffffff', '#000'],
  ])('puts readable text on %s', (background, text) => {
    expect(textColorOn(background)).toBe(text);
  });
});

describe('readableAsText', () => {
  it('keeps a color that is readable already', () => {
    const color = readableAsText('#ffffff', ['#000000'], 'dark');
    expect(getContrastRatio(color, '#ffffff')).toBe(1);
  });

  it.each([
    ['dark', '#0d47a1', ['#0a1929', '#132f4c']],
    ['light', '#ffeb3b', ['#ffffff', '#f5f5f5']],
  ] as const)('shifts a color in %s mode until every background works', (mode, color, on) => {
    expect(getContrastRatio(color, on[0])).toBeLessThan(4.5);
    const text = readableAsText(color, [...on], mode);
    for (const background of on) {
      expect(getContrastRatio(text, background)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each([
    ['dark', '#fff'],
    ['light', '#000'],
  ] as const)('falls back to the strongest color in %s mode', (mode, strongest) => {
    // No single color is readable on both.
    expect(readableAsText('#808080', ['#000000', '#ffffff'], mode)).toBe(strongest);
  });
});
