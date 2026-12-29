'use client';

import { useMemo, useState, type ReactElement } from 'react';
import {
  Alert,
  Box,
  Chip,
  Paper,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import ArticleIcon from '@mui/icons-material/Article';
import ComputerIcon from '@mui/icons-material/Computer';
import DeleteIcon from '@mui/icons-material/Delete';
import ListAltIcon from '@mui/icons-material/ListAlt';
import StorageIcon from '@mui/icons-material/Storage';

import { apiErrorReason, withReason } from '@/lib/apiError';
import { clearClientLogs } from '@/lib/clientLogs';
import { LogRow } from '@/app/components/logs/LogRow';
import { BusyButton } from '@/app/components/ui/BusyButton';
import { useAppLogsConfig } from '@/app/hooks/useRuntimeConfig';
import { useClientLogs } from '@/app/hooks/useClientLogs';
import { useServerLogs } from '@/app/hooks/useServerLogs';
import { useStickToBottom } from '@/app/hooks/useStickToBottom';
import { useTimedPulse } from '@/app/hooks/useTimedPulse';

const FILTERS = {
  all: 'All',
  client: 'Client',
  server: 'Server',
  debug: 'Debug',
  info: 'Info',
  warn: 'Warn',
  error: 'Error',
} as const;

type Filter = keyof typeof FILTERS;

function CountChip({
  icon,
  label,
  full = false,
  highlighted,
}: {
  icon: ReactElement;
  label: string;
  /** New entries now push out old ones. */
  full?: boolean;
  highlighted: boolean;
}) {
  return (
    <Chip
      size="small"
      variant="outlined"
      color={full ? 'warning' : 'default'}
      icon={icon}
      label={label}
      sx={{
        fontWeight: 'bold',
        transition: 'filter 300ms ease',
        filter: highlighted ? 'saturate(1.1) brightness(1.1)' : 'none',
      }}
    />
  );
}

export default function AppLogs() {
  const { clientMaxEntries, serverMaxEntries } = useAppLogsConfig();
  const clientLogs = useClientLogs(clientMaxEntries);
  const { entries: serverLogs, clear: clearServerLogs } = useServerLogs(serverMaxEntries);
  const [filter, setFilter] = useState<Filter>('all');
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);

  const allLogs = useMemo(
    () => [...clientLogs, ...serverLogs].sort((a, b) => a.ts - b.ts),
    [clientLogs, serverLogs],
  );
  const shownLogs = useMemo(
    () =>
      filter === 'all'
        ? allLogs
        : allLogs.filter(({ source, level }) => source === filter || level === filter),
    [filter, allLogs],
  );

  const stickToBottom = useStickToBottom(shownLogs);
  const newest = allLogs.at(-1);
  const highlighted = useTimedPulse(newest && `${newest.source}-${newest.seq}`, 1000);

  const clearLogs = async () => {
    setClearing(true);
    setClearError(null);
    clearClientLogs();
    try {
      await clearServerLogs();
    } catch (error) {
      const reason = apiErrorReason((error as { bodyText?: unknown } | null)?.bodyText);
      setClearError(withReason('Failed to clear the server logs', reason));
    } finally {
      setClearing(false);
    }
  };

  return (
    <Box>
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 2,
          mb: 3,
        }}
      >
        <Box>
          <Typography
            variant="h5"
            gutterBottom
            sx={{ display: 'flex', alignItems: 'center', gap: 1 }}
          >
            <ArticleIcon /> Application Logs
          </Typography>
          <Typography variant="body2" color="textSecondary">
            Frontend console logs + buffered Next.js server logs (live)
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
          <ToggleButtonGroup
            value={filter}
            exclusive
            onChange={(_event, next: Filter | null) => next && setFilter(next)}
            size="small"
            aria-label="Show logs"
            sx={{ flexWrap: 'wrap' }}
          >
            {Object.entries(FILTERS).map(([value, label]) => (
              <ToggleButton key={value} value={value}>
                {label}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          <BusyButton
            variant="outlined"
            startIcon={<DeleteIcon />}
            busy={clearing}
            onClick={() => void clearLogs()}
            size="small"
          >
            Clear
          </BusyButton>
        </Box>
      </Box>

      {clearError && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setClearError(null)}>
          {clearError}
        </Alert>
      )}

      <Paper
        {...stickToBottom}
        sx={{
          bgcolor: 'background.default',
          p: 2,
          maxHeight: '500px',
          overflow: 'auto',
          fontFamily: 'monospace',
          fontSize: '0.875rem',
        }}
      >
        {shownLogs.length === 0 ? (
          <Typography color="textSecondary">No logs to display</Typography>
        ) : (
          // Rows must outlive the removal of older ones: the browser then keeps the scroll
          // position on the text that the user is reading.
          shownLogs.map((entry) => <LogRow key={`${entry.source}-${entry.seq}`} entry={entry} />)
        )}
      </Paper>

      <Box sx={{ mt: 2, display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
        <Typography variant="caption" color="textSecondary">
          Logs:
        </Typography>
        <CountChip
          icon={<ListAltIcon fontSize="small" />}
          label={`shown ${shownLogs.length}`}
          highlighted={highlighted}
        />
        <CountChip
          icon={<ComputerIcon fontSize="small" />}
          label={`client ${clientLogs.length}/${clientMaxEntries}`}
          full={clientLogs.length >= clientMaxEntries}
          highlighted={highlighted}
        />
        <CountChip
          icon={<StorageIcon fontSize="small" />}
          label={`server ${serverLogs.length}/${serverMaxEntries}`}
          full={serverLogs.length >= serverMaxEntries}
          highlighted={highlighted}
        />
        <Typography variant="caption" color="textSecondary">
          (shown is after filters; client/server are buffer last/max)
        </Typography>
      </Box>
    </Box>
  );
}
