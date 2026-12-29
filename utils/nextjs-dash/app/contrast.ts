import { darken, getContrastRatio, lighten, type PaletteMode } from '@mui/material/styles';

/** The least contrast between text and its background that WCAG AA accepts. */
const MIN_CONTRAST = 4.5;

/** Black or white, whichever is readable on the color. One of them always is. */
export function textColorOn(background: string): '#fff' | '#000' {
  return getContrastRatio(background, '#fff') >= MIN_CONTRAST ? '#fff' : '#000';
}

/**
 * Changes a color only as much as needed to be readable as text on all the backgrounds. It aims
 * above the minimum, because hovering tints the background.
 */
export function readableAsText(color: string, backgrounds: string[], mode: PaletteMode): string {
  const shift = mode === 'dark' ? lighten : darken;
  for (let percent = 0; percent < 100; percent += 5) {
    const candidate = shift(color, percent / 100);
    if (backgrounds.every((bg) => getContrastRatio(candidate, bg) >= MIN_CONTRAST + 0.5)) {
      return candidate;
    }
  }
  return mode === 'dark' ? '#fff' : '#000';
}
