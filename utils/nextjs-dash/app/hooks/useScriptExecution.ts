'use client';

import { useState } from 'react';
import { useJobRunner } from '@/app/hooks/useJobRunner';
import { withReason } from '@/lib/apiError';
import { describeJobStatus, isTerminalStatus, type Banner } from '@/lib/jobRunner/model';

/** The name under which a command runs that the user typed. */
export const CUSTOM_COMMAND_NAME = 'Free Text Command';

/** Starts scripts, one at a time, and tells what became of the last one. */
export function useScriptExecution() {
  const runner = useJobRunner();
  const { executing, currentJobId, lastJobStatus, lastCommand, lastLabel } = runner;

  /** What the user asked for last, shown until the job itself reports its title. */
  const [submittedRun, setSubmittedRun] = useState<{ label: string; command: string } | null>(null);
  /** The script that is being submitted. */
  const [startingName, setStartingName] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [dismissedBannerKey, setDismissedBannerKey] = useState<string | null>(null);

  const status = lastJobStatus?.status;
  const isRunning = status === 'RUNNING' || status === 'QUEUED';
  const isTerminal = isTerminalStatus(status);

  // From the click until the orchestrator answers. A second submit in between would replace the
  // first one here, and its job would run without being shown.
  const submitting = executing || startingName !== null;
  const blockedReason = submitting
    ? 'Another script is being started.'
    : currentJobId && isRunning
      ? 'Another job is still running. Wait for it to finish before starting a new one.'
      : null;

  const clearBanner = () => {
    setProblem(null);
    setDismissedBannerKey(null);
  };

  /** Returns whether the orchestrator accepted the command. */
  const execute = async (label: string, command: string): Promise<boolean> => {
    clearBanner();
    setSubmittedRun({ label, command });
    if (blockedReason) {
      setProblem(blockedReason);
      return false;
    }

    // The page must not go on showing the job before this one if the submit fails.
    runner.reset();
    setStartingName(label);
    const result = await runner.runCommand(command, label);
    setStartingName(null);
    if (!result.ok) {
      setProblem(
        result.busy
          ? 'Orchestrator is busy. Try again shortly.'
          : withReason(`Failed to start "${label}"`, result.reason),
      );
    }
    return result.ok;
  };

  const reset = () => {
    clearBanner();
    setSubmittedRun(null);
    runner.reset();
  };

  const banner: Banner | null = problem
    ? { type: 'error', text: problem }
    : describeJobStatus(lastJobStatus, lastLabel ?? CUSTOM_COMMAND_NAME);
  // A dismissed banner stays away until it would say something else.
  const bannerKey = banner && `${status}|${banner.text}`;

  return {
    runner,
    isRunning,
    isTerminal,
    submitting,
    startingName,
    blockedReason,
    execute,
    reset,
    banner: bannerKey === dismissedBannerKey ? null : banner,
    dismissBanner: () => {
      setDismissedBannerKey(bannerKey);
      setProblem(null);
    },
    jobTitle: submittedRun?.label ?? lastLabel ?? '—',
    jobCommand: lastCommand ?? (isRunning ? submittedRun?.command : undefined) ?? '',
  };
}
