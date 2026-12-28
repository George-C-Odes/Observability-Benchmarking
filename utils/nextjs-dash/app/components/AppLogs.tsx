'use client';

import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  Box,
  Typography,
  Button,
  Paper,
  Chip,
  ToggleButtonGroup,
  ToggleButton,
  Tooltip,
  IconButton,
} from '@mui/material';
import DeleteIcon from '@mui/icons-material/Delete';
import ArticleIcon from '@mui/icons-material/Article';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import StorageIcon from '@mui/icons-material/Storage';
import ComputerIcon from '@mui/icons-material/Computer';
import ListAltIcon from '@mui/icons-material/ListAlt';

import { clearClientLogs, setClientLogsMaxEntries, subscribeClientLogs } from '@/lib/clientLogs';
import type { BufferedLogEntry } from '@/lib/logBuffer';
import { mergeServerLogs } from '@/lib/serverLogs';
import { computeReconnectDelay } from '@/lib/jobRunner/random';
import { useAppLogsConfig } from '@/app/hooks/useAppLogsConfig';
import { useStickToBottom } from '@/app/hooks/useStickToBottom';

type UiLevel = 'debug' | 'info' | 'warn' | 'error';
type UiSource = 'client' | 'server';

interface LogEntry {
  /** Unique among entries of the same source. */
  seq: number;
  ts: number;
  level: UiLevel;
  source: UiSource;
  message: string;
  meta?: unknown;
}

function tsToTime(ts: number) {
  return new Date(ts).toLocaleTimeString();
}

function extractRequestId(meta: unknown): string | null {
  if (!meta || typeof meta !== 'object') return null;
  const m = meta as { requestId?: unknown };
  return typeof m.requestId === 'string' && m.requestId.trim() ? m.requestId : null;
}

export default function AppLogs() {
  const { config: appLogsConfig } = useAppLogsConfig();

  const [clientLogs, setClientLogs] = useState<LogEntry[]>([]);
  const [serverLogs, setServerLogs] = useState<BufferedLogEntry[]>([]);
  const [filter, setFilter] = useState<string>('all');

  const lastServerSeqRef = useRef<number | null>(null);
  const [pulseUntilMs, setPulseUntilMs] = useState<number>(0);
  const [pulseNow, setPulseNow] = useState<number>(() => Date.now());

  const pulseActive = pulseUntilMs > 0 && pulseUntilMs > pulseNow;

  const pulseSettleTimerRef = useRef<number | null>(null);

  const pulse = useCallback(() => {
    // Keep glow active for 1s after the last log arrives.
    const until = Date.now() + 1000;
    setPulseUntilMs(until);
    setPulseNow(Date.now());

    // Ensure we don't accumulate timeouts during bursty log streams.
    if (pulseSettleTimerRef.current !== null) {
      window.clearTimeout(pulseSettleTimerRef.current);
      pulseSettleTimerRef.current = null;
    }

    pulseSettleTimerRef.current = window.setTimeout(() => {
      setPulseNow(Date.now());
      pulseSettleTimerRef.current = null;
    }, 1000);
  }, []);

  useEffect(() => {
    return () => {
      if (pulseSettleTimerRef.current !== null) {
        window.clearTimeout(pulseSettleTimerRef.current);
        pulseSettleTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    lastServerSeqRef.current = serverLogs.at(-1)?.seq ?? null;
  }, [serverLogs]);

  // Apply runtime-configured client log cap (in memory).
  useEffect(() => {
    setClientLogsMaxEntries(appLogsConfig.clientMaxEntries);
  }, [appLogsConfig.clientMaxEntries]);

  // Subscribe to captured browser console logs.
  useEffect(() => {
    return subscribeClientLogs((entries) => {
      const mapped: LogEntry[] = entries
        .map((e) => ({
          seq: e.seq,
          ts: e.ts,
          level: e.level as UiLevel,
          source: 'client' as const,
          message: e.message,
        }))
        .slice(-appLogsConfig.clientMaxEntries);

      setClientLogs(mapped);
      if (mapped.length) {
        pulse();
      }
    });
  }, [appLogsConfig.clientMaxEntries, pulse]);

  const appendServerEntries = useCallback(
    (incoming: BufferedLogEntry[]) => {
      if (!incoming.length) return;
      setServerLogs((prev) => mergeServerLogs(prev, incoming, appLogsConfig.serverMaxEntries));
    },
    [appLogsConfig.serverMaxEntries],
  );

  const fallbackSnapshot = useCallback(
    async (signal: AbortSignal) => {
      try {
        const res = await fetch('/api/logs', { signal });
        const data = (await res.json()) as { entries?: BufferedLogEntry[] };
        if (signal.aborted) return;
        appendServerEntries(Array.isArray(data?.entries) ? data.entries : []);
      } catch {
        // ignore
      }
    },
    [appendServerEntries],
  );

  const connectSse = useCallback((lastSeq: number | null) => {
    const query = lastSeq === null ? '' : `?lastEventId=${lastSeq}`;
    return new EventSource(`/api/logs/stream${query}`);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let es: EventSource | null = null;
    let reconnectTimer: number | undefined;
    let failedAttempts = 0;

    // Load a snapshot asynchronously to avoid triggering react-hooks/set-state-in-effect.
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      void fallbackSnapshot(controller.signal);
    });

    const connect = () => {
      try {
        const source = connectSse(lastServerSeqRef.current);
        es = source;

        source.onopen = () => {
          failedAttempts = 0;
          // If stream connects, we can still refresh snapshot once to backfill any missed entries.
          // Run it asynchronously so state updates happen as a reaction to an external event.
          queueMicrotask(() => {
            if (controller.signal.aborted) return;
            void fallbackSnapshot(controller.signal);
          });
        };

        source.onmessage = (evt) => {
          if (controller.signal.aborted) return;
          try {
            const parsed = JSON.parse(evt.data) as BufferedLogEntry;
            if (!parsed?.seq || !parsed.ts || !parsed.level) return;
            if (typeof parsed.message !== 'string') return;
            appendServerEntries([{ ...parsed, source: 'server' }]);
            pulse();
          } catch {
            // ignore
          }
        };

        source.onerror = () => {
          if (controller.signal.aborted || es !== source) return;
          // The browser gives up after an HTTP error, such as a proxy's 502 during a
          // restart. Close the stream and reconnect here so every failure is retried.
          source.close();
          es = null;
          failedAttempts += 1;
          reconnectTimer = window.setTimeout(connect, computeReconnectDelay(failedAttempts));
          queueMicrotask(() => {
            if (controller.signal.aborted) return;
            void fallbackSnapshot(controller.signal);
          });
        };
      } catch {
        queueMicrotask(() => {
          if (controller.signal.aborted) return;
          void fallbackSnapshot(controller.signal);
        });
      }
    };

    connect();

    return () => {
      controller.abort();
      window.clearTimeout(reconnectTimer);
      es?.close();
    };
  }, [appendServerEntries, connectSse, fallbackSnapshot, pulse]);

  const clearLogs = async () => {
    clearClientLogs();
    setServerLogs([]);
    try {
      await fetch('/api/logs', { method: 'DELETE' });
    } catch {
      // ignore
    }
  };

  const handleFilterChange = (_event: React.MouseEvent<HTMLElement>, newFilter: string) => {
    if (newFilter !== null) {
      setFilter(newFilter);
    }
  };

  const mergedLogs = useMemo(() => {
    const merged = [...clientLogs, ...serverLogs];
    merged.sort((a, b) => a.ts - b.ts);
    return merged;
  }, [clientLogs, serverLogs]);

  const filteredLogs = useMemo(() => {
    if (filter === 'all') return mergedLogs;
    if (filter === 'server' || filter === 'client') {
      return mergedLogs.filter((l) => l.source === filter);
    }
    return mergedLogs.filter((log) => log.level === filter);
  }, [filter, mergedLogs]);

  const stickToBottom = useStickToBottom(filteredLogs);

  const getLevelColor = (
    level: string,
  ): 'default' | 'primary' | 'secondary' | 'error' | 'info' | 'success' | 'warning' => {
    switch (level) {
      case 'error':
        return 'error';
      case 'warn':
        return 'warning';
      case 'debug':
        return 'default';
      default:
        return 'info';
    }
  };

  const getSourceColor = (
    source: UiSource,
  ): 'default' | 'primary' | 'secondary' | 'error' | 'info' | 'success' | 'warning' => {
    return source === 'server' ? 'secondary' : 'default';
  };

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // ignore
    }
  };

  const lastClientCount = clientLogs.length;
  const lastServerCount = serverLogs.length;
  const shownCount = filteredLogs.length;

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
          <Typography variant="body2" color="text.secondary">
            Frontend console logs + buffered Next.js server logs (live)
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
          <ToggleButtonGroup
            value={filter}
            exclusive
            onChange={handleFilterChange}
            size="small"
            aria-label="Show logs"
            sx={{ flexWrap: 'wrap' }}
          >
            <ToggleButton value="all">All</ToggleButton>
            <ToggleButton value="client">Client</ToggleButton>
            <ToggleButton value="server">Server</ToggleButton>
            <ToggleButton value="debug">Debug</ToggleButton>
            <ToggleButton value="info">Info</ToggleButton>
            <ToggleButton value="warn">Warn</ToggleButton>
            <ToggleButton value="error">Error</ToggleButton>
          </ToggleButtonGroup>
          <Button variant="outlined" startIcon={<DeleteIcon />} onClick={clearLogs} size="small">
            Clear
          </Button>
        </Box>
      </Box>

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
        {filteredLogs.length === 0 ? (
          <Typography color="text.secondary">No logs to display</Typography>
        ) : (
          filteredLogs.map((log, index) => {
            const rid = log.source === 'server' ? extractRequestId(log.meta) : null;
            return (
              <Box
                // Rows must outlive the removal of older ones: the browser then keeps the
                // scroll position on the text that the user is reading.
                key={`${log.source}-${log.seq}`}
                sx={{
                  py: 0.5,
                  borderBottom: index < filteredLogs.length - 1 ? 1 : 0,
                  borderColor: 'divider',
                }}
              >
                <Box
                  sx={{
                    display: 'flex',
                    flexWrap: { xs: 'wrap', sm: 'nowrap' },
                    alignItems: 'center',
                    gap: 1,
                  }}
                >
                  <Typography
                    component="span"
                    sx={{ color: 'text.secondary', minWidth: '90px', fontSize: '0.75rem' }}
                  >
                    {tsToTime(log.ts)}
                  </Typography>
                  <Chip
                    label={log.source.toUpperCase()}
                    color={getSourceColor(log.source)}
                    size="small"
                    sx={{ minWidth: '75px', fontSize: '0.7rem', height: '20px' }}
                  />
                  <Chip
                    label={log.level.toUpperCase()}
                    color={getLevelColor(log.level)}
                    size="small"
                    sx={{ minWidth: '70px', fontSize: '0.7rem', height: '20px' }}
                  />
                  {rid && (
                    <Tooltip title={`Request ID: ${rid}`} arrow>
                      <Chip
                        label={`RID ${rid.slice(0, 6)}`}
                        size="small"
                        variant="outlined"
                        sx={{ fontSize: '0.7rem', height: '20px' }}
                        onClick={() => void copyText(rid)}
                        onDelete={() => void copyText(rid)}
                        deleteIcon={
                          <IconButton
                            size="small"
                            aria-label={`Copy request ID ${rid.slice(0, 6)}`}
                          >
                            <ContentCopyIcon fontSize="inherit" />
                          </IconButton>
                        }
                      />
                    </Tooltip>
                  )}
                  <Typography
                    component="span"
                    sx={{ wordBreak: 'break-word', flex: { xs: '1 1 100%', sm: 1 }, minWidth: 0 }}
                  >
                    {log.message}
                  </Typography>
                </Box>
              </Box>
            );
          })
        )}
      </Paper>

      <Box sx={{ mt: 2, display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
        <Typography variant="caption" color="text.secondary">
          Logs:
        </Typography>

        <Chip
          size="small"
          variant="outlined"
          icon={<ListAltIcon fontSize="small" />}
          label={`shown ${shownCount}`}
          sx={{
            fontWeight: 'bold',
            transition: 'filter 300ms ease, box-shadow 220ms ease',
            filter: pulseActive ? 'saturate(1.1)' : 'none',
            boxShadow: pulseActive
              ? '0 0 0 4px rgba(255,255,255,0.06), 0 0 10px 2px rgba(255,255,255,0.06)'
              : 'none',
          }}
        />

        <Chip
          size="small"
          variant="outlined"
          color={lastClientCount >= appLogsConfig.clientMaxEntries ? 'warning' : 'default'}
          icon={<ComputerIcon fontSize="small" />}
          label={`client ${lastClientCount}/${appLogsConfig.clientMaxEntries}`}
          sx={{
            fontWeight: 'bold',
            transition: 'filter 300ms ease',
            filter: pulseActive ? 'saturate(1.1)' : 'none',
          }}
        />

        <Chip
          size="small"
          variant="outlined"
          color={lastServerCount >= appLogsConfig.serverMaxEntries ? 'warning' : 'default'}
          icon={<StorageIcon fontSize="small" />}
          label={`server ${lastServerCount}/${appLogsConfig.serverMaxEntries}`}
          sx={{
            fontWeight: 'bold',
            transition: 'filter 300ms ease',
            filter: pulseActive ? 'saturate(1.1)' : 'none',
          }}
        />

        <Typography variant="caption" color="text.secondary">
          (shown is after filters; client/server are buffer last/max)
        </Typography>
      </Box>
    </Box>
  );
}
