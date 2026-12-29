'use client';

import { memo } from 'react';
import { Box, Chip, Tooltip, Typography } from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import { TOUCH } from '@/app/media';
import type { LogEntry, LogLevel } from '@/lib/loggingTypes';

const LEVEL_COLORS = {
  debug: 'default',
  info: 'info',
  warn: 'warning',
  error: 'error',
} as const satisfies Record<LogLevel, string>;

const ROW_SX = {
  display: 'flex',
  flexWrap: { xs: 'wrap', sm: 'nowrap' },
  alignItems: 'center',
  gap: 1,
  py: 0.5,
  '&:not(:last-child)': { borderBottom: 1, borderColor: 'divider' },
} as const;
const TIME_SX = { color: 'text.secondary', minWidth: '90px', fontSize: '0.75rem' } as const;
const SOURCE_SX = { minWidth: '75px', fontSize: '0.7rem', height: '20px' } as const;
const LEVEL_SX = { minWidth: '70px', fontSize: '0.7rem', height: '20px' } as const;
const REQUEST_ID_SX = {
  fontSize: '0.7rem',
  height: '24px',
  flexShrink: 0,
  [TOUCH]: { height: '44px' },
} as const;
const MESSAGE_SX = {
  wordBreak: 'break-word',
  flex: { xs: '1 1 100%', sm: 1 },
  minWidth: 0,
} as const;

function readRequestId({ source, meta }: LogEntry): string | null {
  if (source !== 'server' || !meta || typeof meta !== 'object') return null;
  const { requestId } = meta as { requestId?: unknown };
  return typeof requestId === 'string' && requestId.trim() ? requestId : null;
}

function RequestIdChip({ requestId }: { requestId: string }) {
  const shortId = requestId.slice(0, 6);
  return (
    <Tooltip title={`Request ID: ${requestId}`} describeChild arrow>
      <Chip
        label={`RID ${shortId}`}
        aria-label={`Copy request ID ${shortId}`}
        icon={<ContentCopyIcon />}
        size="small"
        variant="outlined"
        sx={REQUEST_ID_SX}
        onClick={() => {
          // Without clipboard access there is nothing to do.
          navigator.clipboard?.writeText(requestId).catch(() => {});
        }}
      />
    </Tooltip>
  );
}

/** Memoised: the log has hundreds of rows, and entries never change. */
export const LogRow = memo(function LogRow({ entry }: { entry: LogEntry }) {
  const requestId = readRequestId(entry);
  return (
    <Box sx={ROW_SX}>
      <Typography component="span" sx={TIME_SX}>
        {new Date(entry.ts).toLocaleTimeString()}
      </Typography>
      <Chip
        label={entry.source.toUpperCase()}
        color={entry.source === 'server' ? 'secondary' : 'default'}
        size="small"
        sx={SOURCE_SX}
      />
      <Chip
        label={entry.level.toUpperCase()}
        color={LEVEL_COLORS[entry.level] ?? 'default'}
        size="small"
        sx={LEVEL_SX}
      />
      {requestId && <RequestIdChip requestId={requestId} />}
      <Typography component="span" sx={MESSAGE_SX}>
        {entry.message}
      </Typography>
    </Box>
  );
});
