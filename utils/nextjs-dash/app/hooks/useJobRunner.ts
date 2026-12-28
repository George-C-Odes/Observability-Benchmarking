'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useScriptRunnerConfig } from '@/app/hooks/useScriptRunnerConfig';

import { useJobEventStream } from './useJobEventStream';
import { useSavedJobState } from './useSavedJobState';
import { getCryptoRandom } from '@/lib/jobRunner/random';

export type { JobStatus, RunResult } from '@/lib/jobRunner/model';
import type { JobStatus, RunResult } from '@/lib/jobRunner/model';
import { getRestoredJobState, writePersistedState } from '@/lib/jobRunner/storage';
import type { RestoredJobState } from '@/lib/jobRunner/storage';
import { browserJobTransport, type JobTransport } from '@/lib/jobRunner/transport';

/** Kept together so that a saved log always matches the point its stream resumes from. */
type ExecutionLog = {
  lines: string[];
  /** How many lines were dropped before the first one. */
  firstLineNumber: number;
  lastEventId: string | null;
};

const EMPTY_LOG: ExecutionLog = { lines: [], firstLineNumber: 0, lastEventId: null };

function dropOldLines(log: ExecutionLog, maxLines: number): ExecutionLog {
  const excess = log.lines.length - maxLines;
  if (excess <= 0) return log;
  return {
    ...log,
    lines: log.lines.slice(excess),
    firstLineNumber: log.firstLineNumber + excess,
  };
}

/**
 * How many lines the log may hold while the user has scrolled up. Dropping old lines
 * would move the text being read; never dropping any would let a long job fill the memory.
 */
const MAX_UNFOLLOWED_LOG_LINES = 5000;

type UseJobRunnerState = {
  executing: boolean;
  eventLogs: string[];
  /** The number of the first line in `eventLogs`. It grows as old lines are dropped. */
  firstLogLineNumber: number;
  clearEventLogs: () => void;
  /** Tells whether the user watches the end of the log. Old lines are kept longer while not. */
  setLogFollowed: (followed: boolean) => void;
  /**
   * Fully resets the script-runner execution state (as if no runs were performed).
   * Clears persisted session state and closes any active SSE stream.
   */
  reset: () => void;
  runCommand: (command: string, label?: string) => Promise<RunResult>;
  currentJobId: string | null;
  lastJobStatus: JobStatus | null;
  reconnectCount: number;
  lastCommand: string | null;
  /** Label/title for the currently running job (script name). */
  lastLabel: string | null;
  sseConnected: boolean;
  sseLastError: string | null;
  maxExecutionLogLines: number;
};

function makeTabId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    const rand = Math.floor(getCryptoRandom() * 1_000_000);
    return `${Date.now()}-${rand}`;
  } catch {
    return `${Date.now()}-tab`;
  }
}

function makeRunId(tabId: string, gen: number): string {
  return `${tabId}-${gen}-${Date.now()}`;
}

// Ensure we never treat a non-string jobId as valid (prevents '[object Object]' URLs and React crashes).
export function useJobRunner(transport: JobTransport = browserJobTransport): UseJobRunnerState {
  const { config: scriptRunnerConfig } = useScriptRunnerConfig();

  const [restoredState] = useState<RestoredJobState | null>(() =>
    getRestoredJobState(scriptRunnerConfig.maxExecutionLogLines),
  );

  const [executing, setExecuting] = useState(false);
  const [executionLog, setExecutionLog] = useState<ExecutionLog>(() =>
    restoredState
      ? {
          ...EMPTY_LOG,
          lines: restoredState.eventLogs,
          lastEventId: restoredState.lastEventId,
        }
      : EMPTY_LOG,
  );
  const eventLogs = executionLog.lines;
  const [currentJobId, setCurrentJobId] = useState<string | null>(
    () => restoredState?.jobId || null,
  );
  const [lastJobStatus, setLastJobStatus] = useState<JobStatus | null>(
    () => restoredState?.lastJobStatus || null,
  );
  const [lastCommand, setLastCommand] = useState<string | null>(
    () => restoredState?.lastCommand || null,
  );
  const [lastLabel, setLastLabel] = useState<string | null>(() => restoredState?.lastLabel || null);
  const tabIdRef = useRef<string>(makeTabId());
  const runningJobIdRef = useRef<string | null>(restoredState?.jobId || null);
  const jobGenerationRef = useRef(0);
  const runIdRef = useRef<string | null>(restoredState?.runId || null);

  const streamJobEventsRef = useRef<
    ((jobId: string, generation: number, resumeAfter: string | null) => void) | null
  >(null);

  const logFollowedRef = useRef(true);

  const saveJobState = useSavedJobState(runningJobIdRef);

  const appendLog = useCallback(
    (line: string, eventId?: string) => {
      const limit = scriptRunnerConfig.maxExecutionLogLines;
      const maxLines = logFollowedRef.current ? limit : Math.max(limit, MAX_UNFOLLOWED_LOG_LINES);
      setExecutionLog((prev) =>
        dropOldLines(
          { ...prev, lines: [...prev.lines, line], lastEventId: eventId || prev.lastEventId },
          maxLines,
        ),
      );
    },
    [scriptRunnerConfig.maxExecutionLogLines],
  );

  const setLogFollowed = useCallback(
    (followed: boolean) => {
      logFollowedRef.current = followed;
      if (!followed) return;
      setExecutionLog((prev) => dropOldLines(prev, scriptRunnerConfig.maxExecutionLogLines));
    },
    [scriptRunnerConfig.maxExecutionLogLines],
  );

  const { streamJobEvents, resetStream, prepareRun, sseConnected, sseLastError, reconnectCount } =
    useJobEventStream({
      transport,
      timeoutMs: scriptRunnerConfig.eventStreamTimeoutMs,
      initialReconnectCount: restoredState?.reconnectCount || 0,
      lastLabel,
      appendLog,
      runningJobIdRef,
      jobGenerationRef,
      runIdRef,
      setLastJobStatus,
    });

  const clearEventLogs = useCallback(() => {
    // Keep the position, so that reconnecting doesn't bring the cleared text back.
    setExecutionLog((prev) => ({ ...EMPTY_LOG, lastEventId: prev.lastEventId }));
  }, []);

  const reset = useCallback(() => {
    resetStream();
    runningJobIdRef.current = null;
    runIdRef.current = null;
    jobGenerationRef.current += 1;
    setExecuting(false);
    setExecutionLog(EMPTY_LOG);
    setCurrentJobId(null);
    setLastJobStatus(null);
    setLastCommand(null);
    setLastLabel(null);
    writePersistedState(null);
  }, [resetStream]);

  useEffect(() => {
    streamJobEventsRef.current = streamJobEvents;
  }, [streamJobEvents]);

  useEffect(() => {
    if (!restoredState?.shouldReconnect) return;

    jobGenerationRef.current += 1;
    const generation = jobGenerationRef.current;
    const timer = window.setTimeout(() => {
      streamJobEventsRef.current?.(restoredState.jobId, generation, restoredState.lastEventId);
    }, 0);

    return () => {
      window.clearTimeout(timer);
    };
  }, [restoredState]);

  useEffect(() => {
    const jobId = runningJobIdRef.current;
    if (!jobId) return;

    saveJobState({
      jobId,
      runId: runIdRef.current,
      lastCommand,
      lastLabel,
      reconnectCount,
      lastJobStatus,
      eventLogsTail: executionLog.lines.slice(-scriptRunnerConfig.maxExecutionLogLines),
      lastEventId: executionLog.lastEventId,
    });
  }, [
    saveJobState,
    executionLog,
    lastJobStatus,
    reconnectCount,
    lastCommand,
    lastLabel,
    scriptRunnerConfig.maxExecutionLogLines,
  ]);

  const handleFailedSubmit = useCallback(
    (
      outcome: { status: number; message: string; reason?: string; isBusy: boolean },
      effectiveLabel: string,
    ): RunResult => {
      const { status, message, reason, isBusy } = outcome;
      if (isBusy) {
        appendLog('[client] Orchestrator rejected job submit as busy (503).');
        appendLog(
          message ? `[client] ${message}` : '[client] Try again once the active job completes.',
        );
      } else {
        const msgSuffix = message ? ` - ${message}` : '';
        appendLog(`[client] Submit failed: HTTP ${status}${msgSuffix}`);
      }

      const failLine = isBusy ? 'Orchestrator busy (HTTP 503).' : `Submit failed (HTTP ${status}).`;
      setLastJobStatus({
        jobId: 'N/A',
        status: 'FAILED',
        finishedAt: new Date().toISOString(),
        lastLine: failLine,
        title: effectiveLabel,
      });

      return { ok: false, job: null, output: `HTTP ${status} - ${message}`, busy: isBusy, reason };
    },
    [appendLog],
  );

  const handleSuccessfulSubmit = useCallback(
    (
      outcome: { jobId: string; requestId?: string },
      command: string,
      effectiveLabel: string,
      generation: number,
      runId: string,
    ): RunResult => {
      const { jobId, requestId } = outcome;
      runningJobIdRef.current = jobId;
      setCurrentJobId(jobId);

      const queuedStatus: JobStatus = { jobId, status: 'QUEUED', title: effectiveLabel };

      writePersistedState({
        jobId,
        runId,
        lastCommand: command,
        lastLabel: effectiveLabel,
        reconnectCount: 0,
        lastJobStatus: queuedStatus,
        eventLogsTail: [`[client] Starting command: ${command}`],
        lastEventId: null,
      });

      setLastJobStatus(queuedStatus);
      streamJobEvents(jobId, generation);

      const ridTxt = requestId ? ` rid=${requestId}` : '';
      return {
        ok: true,
        job: queuedStatus,
        output: `Job ID: ${jobId}${ridTxt}`,
      };
    },
    [streamJobEvents],
  );

  const runCommand = useCallback(
    async (command: string, label?: string): Promise<RunResult> => {
      setExecuting(true);
      const tabId = tabIdRef.current;

      jobGenerationRef.current += 1;
      const generation = jobGenerationRef.current;

      setExecutionLog(EMPTY_LOG);
      prepareRun();
      setLastJobStatus(null);

      const runId = makeRunId(tabId, generation);
      runIdRef.current = runId;

      const effectiveLabel = label || 'Free Text Command';
      setLastLabel(effectiveLabel);
      setLastCommand(command);

      appendLog(`[client] Starting command: ${command}`);

      try {
        const outcome = await transport.submitJobCommand(command, effectiveLabel, tabId, runId);
        if (!outcome.success) {
          return handleFailedSubmit(outcome, effectiveLabel);
        }

        return handleSuccessfulSubmit(outcome, command, effectiveLabel, generation, runId);
      } catch (err) {
        return { ok: false, job: null, output: String(err) };
      } finally {
        setExecuting(false);
      }
    },
    [appendLog, handleFailedSubmit, handleSuccessfulSubmit, transport, prepareRun],
  );

  return {
    executing,
    eventLogs,
    firstLogLineNumber: executionLog.firstLineNumber,
    clearEventLogs,
    setLogFollowed,
    reset,
    runCommand,
    currentJobId,
    lastJobStatus,
    reconnectCount,
    lastCommand,
    lastLabel,
    sseConnected,
    sseLastError,
    maxExecutionLogLines: scriptRunnerConfig.maxExecutionLogLines,
  };
}
