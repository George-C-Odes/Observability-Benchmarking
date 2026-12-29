'use client';

import {
  createTheme,
  darken,
  lighten,
  type Palette,
  type PaletteColor,
  type PaletteOptions,
} from '@mui/material/styles';
import { readableAsText, textColorOn } from '@/app/contrast';
import { MOTION_OK } from '@/app/media';
import { themeOptions, type ThemeOption } from '@/lib/themeOptions';

declare module '@mui/material/styles' {
  interface PaletteColor {
    /** The color as text. `main` is a fill, and as text often too close to the background. */
    text: string;
  }
  interface SimplePaletteColorOptions {
    text?: string;
  }
}

const COLORS = ['primary', 'secondary', 'error', 'warning', 'info', 'success'] as const;

function createPalette({ mode, primary, secondary, background }: ThemeOption) {
  const { palette } = createTheme({
    palette: {
      mode,
      primary: { main: primary },
      secondary: { main: secondary },
      background: background ?? {
        default: mode === 'dark' ? '#0a1929' : '#ffffff',
        paper: mode === 'dark' ? '#132f4c' : '#f5f5f5',
      },
    },
  });
  const { default: page, paper } = palette.background;
  // In dark mode MUI lightens raised surfaces, by 8% for the panel around the tabs.
  const surfaces = [page, paper, ...(mode === 'dark' ? [lighten(paper, 0.09)] : [])];

  const colors = COLORS.map((name) => {
    const color = palette[name];
    const contrastText = textColorOn(color.main);
    return [
      name,
      {
        ...color,
        contrastText,
        // MUI fills hovered buttons and chips with this, so it must suit the same text.
        dark: contrastText === '#fff' ? darken(color.main, 0.2) : lighten(color.main, 0.2),
        text: readableAsText(color.main, surfaces, mode),
      },
    ];
  });
  return {
    mode,
    background: palette.background,
    ...Object.fromEntries(colors),
    text: palette.text,
  } as Pick<ThemeOption, 'mode'> &
    Pick<PaletteOptions, 'background'> &
    Pick<Palette, 'text'> &
    Record<(typeof COLORS)[number], PaletteColor>;
}

export function createCustomTheme(themeId: string) {
  const option = themeOptions.find((t) => t.id === themeId) || themeOptions[0];

  const palette = createPalette(option);

  return createTheme({
    palette,
    typography: {
      fontFamily: '"Roboto", "Helvetica", "Arial", sans-serif',
      h4: {
        fontWeight: 600,
      },
      h5: {
        fontWeight: 600,
      },
      h6: {
        fontWeight: 500,
      },
    },
    // Turns off MUI's own transitions for users who ask their system for less motion.
    motion: { reducedMotion: 'system' },
    components: {
      MuiTypography: {
        defaultProps: {
          // The page title is the only h1, so section titles start at h2 whatever their size.
          variantMapping: { h5: 'h2', h6: 'h3', subtitle2: 'h3' },
        },
      },
      MuiCard: {
        styleOverrides: {
          root: {
            backgroundImage: 'none',
            transition: 'transform 0.3s ease-in-out, box-shadow 0.3s ease-in-out',
            '&:hover': {
              boxShadow:
                option.mode === 'dark'
                  ? '0 8px 24px rgba(0, 0, 0, 0.4)'
                  : '0 8px 24px rgba(0, 0, 0, 0.15)',
            },
            [MOTION_OK]: { '&:hover': { transform: 'translateY(-4px)' } },
          },
        },
      },
      MuiButton: {
        styleOverrides: {
          root: {
            variants: COLORS.map((color) => ({
              props: { color },
              style: {
                '--variant-textColor': palette[color].text,
                '--variant-outlinedColor': palette[color].text,
              },
            })),
            textTransform: 'none',
            transition: 'all 0.3s ease-in-out',
            [MOTION_OK]: { '&:hover': { transform: 'scale(1.05)' } },
          },
        },
      },
      MuiFormLabel: {
        styleOverrides: {
          root: {
            '&.Mui-focused': { color: palette.primary.text },
            '&.Mui-error': { color: palette.error.text },
          },
        },
      },
      MuiFormHelperText: {
        styleOverrides: { root: { '&.Mui-error': { color: palette.error.text } } },
      },
      MuiChip: {
        styleOverrides: {
          root: {
            variants: COLORS.map((color) => ({
              props: { variant: 'outlined', color },
              style: { color: palette[color].text },
            })),
            fontWeight: 500,
            transition: 'all 0.2s ease-in-out',
            [MOTION_OK]: { '&:hover': { transform: 'scale(1.1)' } },
          },
        },
      },
      MuiIconButton: {
        styleOverrides: {
          root: {
            transition: 'all 0.2s ease-in-out',
            [MOTION_OK]: { '&:hover': { transform: 'rotate(15deg) scale(1.1)' } },
          },
        },
      },
      MuiToggleButton: {
        styleOverrides: { root: { color: palette.text.secondary } },
      },
      MuiPaper: {
        styleOverrides: {
          root: {
            transition: 'box-shadow 0.3s ease-in-out',
          },
        },
      },
      MuiTab: {
        styleOverrides: {
          root: {
            '&.Mui-selected': { color: palette.primary.text },
            transition: 'all 0.3s ease-in-out',
            [MOTION_OK]: { '&:hover': { transform: 'translateY(-2px)' } },
          },
        },
      },
    },
  });
}
