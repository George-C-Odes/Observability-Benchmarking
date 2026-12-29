'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { subscribeEnvFileSaved } from '@/lib/envFileChanges';

/**
 * `unreadable` means that the file could not be read, so HOST_REPO may well be set. `outdated`
 * means that the orchestrator is older than this dashboard, and doesn't tell.
 */
type HostRepoStatus = 'checking' | 'set' | 'missing' | 'unreadable' | 'outdated';

async function readHostRepoStatus(): Promise<HostRepoStatus> {
  try {
    const res = await fetch('/api/env', {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return 'unreadable';
    const { hostRepoSet } = (await res.json()) as { hostRepoSet?: unknown };
    if (typeof hostRepoSet !== 'boolean') return 'outdated';
    return hostRepoSet ? 'set' : 'missing';
  } catch {
    return 'unreadable';
  }
}

/**
 * Tracks whether HOST_REPO is set in compose/.env. Checks again when the file is saved in
 * the dashboard and, while the answer is not `set`, on returning to the window, because the
 * file can also be edited outside it.
 */
export function useHostRepoStatus(): { status: HostRepoStatus; recheck: () => void } {
  const [status, setStatus] = useState<HostRepoStatus>('checking');
  const latestCheckRef = useRef(0);

  const recheck = useCallback(() => {
    latestCheckRef.current += 1;
    const check = latestCheckRef.current;
    void readHostRepoStatus().then((next) => {
      if (latestCheckRef.current === check) setStatus(next);
    });
  }, []);

  useEffect(() => {
    recheck();
    const unsubscribe = subscribeEnvFileSaved(recheck);
    return () => {
      unsubscribe();
      // Ignore a check that is still running.
      latestCheckRef.current += 1;
    };
  }, [recheck]);

  const blocked = status !== 'checking' && status !== 'set';
  useEffect(() => {
    if (!blocked) return;
    window.addEventListener('focus', recheck);
    return () => window.removeEventListener('focus', recheck);
  }, [blocked, recheck]);

  return { status, recheck };
}
