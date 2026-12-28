'use client';

import { createTheme } from '@mui/material/styles';
import { MOTION_OK } from '@/app/motion';
import { themeOptions } from '@/app/themeOptions';

export { themeOptions } from '@/app/themeOptions';
export type { ThemeOption } from '@/app/themeOptions';

export function createCustomTheme(themeId: string) {
  const option = themeOptions.find((t) => t.id === themeId) || themeOptions[0];

  return createTheme({
    palette: {
      mode: option.mode,
      primary: {
        main: option.primary,
      },
      secondary: {
        main: option.secondary,
      },
      background: option.background || {
        default: option.mode === 'dark' ? '#0a1929' : '#ffffff',
        paper: option.mode === 'dark' ? '#132f4c' : '#f5f5f5',
      },
    },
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
            textTransform: 'none',
            transition: 'all 0.3s ease-in-out',
            [MOTION_OK]: { '&:hover': { transform: 'scale(1.05)' } },
          },
        },
      },
      MuiChip: {
        styleOverrides: {
          root: {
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
            transition: 'all 0.3s ease-in-out',
            [MOTION_OK]: { '&:hover': { transform: 'translateY(-2px)' } },
          },
        },
      },
    },
    transitions: {
      duration: {
        shortest: 150,
        shorter: 200,
        short: 250,
        standard: 300,
        complex: 375,
        enteringScreen: 225,
        leavingScreen: 195,
      },
      easing: {
        easeInOut: 'cubic-bezier(0.4, 0, 0.2, 1)',
        easeOut: 'cubic-bezier(0.0, 0, 0.2, 1)',
        easeIn: 'cubic-bezier(0.4, 0, 1, 1)',
        sharp: 'cubic-bezier(0.4, 0, 0.6, 1)',
      },
    },
  });
}

// Export default theme for initial load
const defaultTheme = createCustomTheme('dark');
export default defaultTheme;
