'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { writePersistedState } from '@/lib/jobRunner/storage';
import type { PersistedJobState } from '@/lib/jobRunner/storage';

const SAVE_INTERVAL_MS = 1000;

/**
 * Saves the running job so that a reload can continue it. Each save writes the whole
 * log, so output is saved at most once per interval, and at once when the page goes away.
 *
 * If a save is still missed, nothing is lost: the state holds the event ID that its log
 * ends with, and the stream resumes from there.
 *
 * @returns a function that schedules the given state to be saved
 */
export function useSavedJobState(
  runningJobIdRef: RefObject<string | null>,
): (state: PersistedJobState) => void {
  const pendingRef = useRef<PersistedJobState | null>(null);
  const timerRef = useRef<number | null>(null);

  const flush = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const state = pendingRef.current;
    pendingRef.current = null;
    // The job may have been reset, failed or replaced since this was scheduled.
    if (state && state.jobId === runningJobIdRef.current) writePersistedState(state);
  }, [runningJobIdRef]);

  useEffect(() => {
    const flushWhenHidden = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', flushWhenHidden);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', flushWhenHidden);
      flush();
    };
  }, [flush]);

  return useCallback(
    (state) => {
      pendingRef.current = state;
      timerRef.current ??= window.setTimeout(flush, SAVE_INTERVAL_MS);
    },
    [flush],
  );
}
