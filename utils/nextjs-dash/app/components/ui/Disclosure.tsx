'use client';

import type { ReactNode } from 'react';
import { Box } from '@mui/material';
import { TOUCH } from '@/app/media';

/** Details that are shown on request, with a mouse, a finger or the keyboard. */
export function Disclosure({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <Box
      component="details"
      sx={{
        typography: 'caption',
        color: 'text.secondary',
        minWidth: 0,
        '& > summary': {
          cursor: 'pointer',
          width: 'fit-content',
          lineHeight: '24px',
          [TOUCH]: { lineHeight: '44px' },
        },
      }}
    >
      <summary>{summary}</summary>
      {children}
    </Box>
  );
}

/** A command or a response, exactly as it is. */
export function CodeBlock({ children }: { children: string }) {
  return (
    <Box
      component="pre"
      sx={{
        m: 0,
        p: 1,
        maxHeight: 240,
        overflow: 'auto',
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere',
        bgcolor: 'action.hover',
        color: 'text.primary',
        borderRadius: 1,
      }}
    >
      {children}
    </Box>
  );
}
