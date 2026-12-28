'use client';

import { Box, CircularProgress } from '@mui/material';
import { catchError, type ErrorInfo } from 'next/error';
import { lazy, Suspense, useState, type ComponentType } from 'react';
import { useLogCrash } from '@/app/hooks/useLogCrash';
import { CrashNotice } from './CrashNotice';

type LoadTab = () => Promise<{ default: ComponentType }>;

interface LazyTabPanelProps {
  label: string;
  /** Imports the tab's code, so that it is downloaded only when the tab is opened. */
  load: LoadTab;
  index: number;
  active: boolean;
  visited: boolean;
}

function TabCrashNotice({
  label,
  error,
  onRetry,
}: {
  label: string;
  error: unknown;
  onRetry: () => void;
}) {
  const title = `${label} crashed`;
  useLogCrash('Tab', title, error);
  return <CrashNotice title={title} error={error} onRetry={onRetry} />;
}

/** Keeps a crash inside its tab, so that the other tabs keep their state. */
const TabErrorBoundary = catchError(({ label }: { label: string }, { error, reset }: ErrorInfo) => (
  // `reset` and not `retry`, which would also refetch the page from the server.
  <TabCrashNotice label={label} error={error} onRetry={reset} />
));

function TabContent({ load }: { load: LoadTab }) {
  // `lazy` remembers a failed download, so each mount, and with it each retry, needs its own.
  const [Content] = useState(() => lazy(load));

  return (
    <Suspense
      fallback={
        <Box
          sx={{
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            minHeight: '200px',
          }}
        >
          <CircularProgress />
        </Box>
      }
    >
      <Content />
    </Suspense>
  );
}

/**
 * Lazy-mount tab panel: content is mounted only once the tab has been visited
 * at least once ("mount once, keep alive"). This prevents all tabs from
 * mounting simultaneously (the root cause of laggy initial tab transitions),
 * while avoiding a re-mount/re-fetch when switching back to a previously visited tab.
 */
export function LazyTabPanel({ label, load, index, active, visited }: LazyTabPanelProps) {
  // Don't render the subtree at all until the tab has been visited.
  if (!visited) return null;

  return (
    <Box
      role="tabpanel"
      id={`tabpanel-${index}`}
      aria-labelledby={`tab-${index}`}
      sx={{
        display: active ? 'block' : 'none',
        p: 3,
        opacity: active ? 1 : 0,
        transform: active ? 'translateY(0px)' : 'translateY(8px)',
        transition: 'opacity 180ms ease, transform 180ms ease',
      }}
    >
      <TabErrorBoundary label={label}>
        <TabContent load={load} />
      </TabErrorBoundary>
    </Box>
  );
}
