'use client';

import type { ReactNode } from 'react';
import { Box, Typography } from '@mui/material';

/** One labelled value of a service. */
export function DataRow({
  label,
  color = 'text.primary',
  children,
}: {
  label: string;
  color?: 'text.primary' | 'error.text';
  children: ReactNode;
}) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minHeight: 22, py: 0.125 }}>
      <Typography
        variant="caption"
        sx={{
          width: 64,
          color: 'text.secondary',
          fontWeight: 600,
          lineHeight: 1.2,
          flex: '0 0 auto',
        }}
      >
        {label}
      </Typography>
      <Typography
        variant="caption"
        sx={{ color, lineHeight: 1.2, overflowWrap: 'anywhere', minWidth: 0 }}
      >
        {children}
      </Typography>
    </Box>
  );
}
