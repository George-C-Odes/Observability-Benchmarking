'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Typography } from '@mui/material';
import CodeIcon from '@mui/icons-material/Code';
import TerminalIcon from '@mui/icons-material/Terminal';
import { useCopyFeedback } from '@/app/hooks/useCopyFeedback';
import { useHostRepoStatus } from '@/app/hooks/useHostRepoStatus';
import { CUSTOM_COMMAND_NAME, useScriptExecution } from '@/app/hooks/useScriptExecution';
import { useScripts, type Script } from '@/app/hooks/useScripts';
import { useTimedPulse } from '@/app/hooks/useTimedPulse';
import { CurrentExecution } from './scripts/CurrentExecution';
import { CustomCommand } from './scripts/CustomCommand';
import { ExecutionLogs } from './scripts/ExecutionLogs';
import { ScriptSection } from './scripts/ScriptSection';
import { PageLoading } from './ui/PageLoading';
import { ReloadButton } from './ui/ReloadButton';

const SECTIONS = [
  { category: 'build-img', title: 'Build Images', color: 'primary' },
  { category: 'multi-cont', title: 'Multi-Container Orchestration', color: 'secondary' },
  { category: 'single-cont', title: 'Single Container', color: 'info' },
  { category: 'test', title: 'Tests', color: 'success' },
] as const satisfies readonly { category: Script['category']; [key: string]: string }[];

const ENV_PROBLEMS = {
  missing: 'HOST_REPO not set in .env',
  unreadable: "Can't read compose/.env. The orchestrator may be down. Use Refresh to try again.",
  outdated:
    'The orchestrator is older than this dashboard. Rebuild both images, and start both containers again.',
};

export default function ScriptRunner() {
  const { scripts, loading, refreshing, error, refresh } = useScripts();
  const {
    runner,
    isRunning,
    isTerminal,
    submitting,
    startingName,
    blockedReason,
    execute,
    reset,
    banner,
    dismissBanner,
    jobTitle,
    jobCommand,
  } = useScriptExecution();
  const { currentJobId, lastJobStatus, eventLogs, sseConnected, sseLastError, reconnectCount } =
    runner;
  const { copiedText, copy } = useCopyFeedback();
  const { status: hostRepoStatus, recheck: recheckHostRepo } = useHostRepoStatus();
  const envProblem =
    hostRepoStatus === 'checking' || hostRepoStatus === 'set' ? null : ENV_PROBLEMS[hostRepoStatus];

  const [loadErrorDismissed, setLoadErrorDismissed] = useState(false);
  const [showCustomCommand, setShowCustomCommand] = useState(false);
  const [showEventLogs, setShowEventLogs] = useState(false);
  const [showStreamIssueChip, setShowStreamIssueChip] = useState(false);
  const [runtimeNowMs, setRuntimeNowMs] = useState(() => Date.now());
  const customCommandToggleRef = useRef<HTMLButtonElement>(null);
  const customCommandRef = useRef<HTMLDivElement>(null);

  const statusPulseOn = useTimedPulse(lastJobStatus?.status, 650);
  const terminalPulseOn = useTimedPulse(isTerminal, 1600);

  useEffect(() => {
    if (!isRunning) return;
    const id = window.setInterval(() => setRuntimeNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isRunning]);

  // Not for an interruption that is over at once.
  const streamIssue = Boolean(sseLastError && currentJobId && !isTerminal);
  useEffect(() => {
    const id = window.setTimeout(() => setShowStreamIssueChip(streamIssue), streamIssue ? 500 : 0);
    return () => window.clearTimeout(id);
  }, [streamIssue]);

  const run = (label: string, command: string) => {
    setShowEventLogs(true);
    return execute(label, command);
  };

  const closeCustomCommand = () => {
    // The focused button is about to go away with the box.
    if (customCommandRef.current?.contains(document.activeElement)) {
      customCommandToggleRef.current?.focus();
    }
    setShowCustomCommand(false);
  };

  const handleRefresh = () => {
    setLoadErrorDismissed(false);
    void refresh();
    recheckHostRepo();
  };

  if (loading) return <PageLoading />;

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
            <TerminalIcon /> Script Runner
          </Typography>
          <Typography variant="body2" color="textSecondary">
            Execute scripts from the .run directory with environment parameters
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 2 }}>
          <ReloadButton variant="outlined" busy={refreshing} onClick={handleRefresh}>
            Refresh
          </ReloadButton>
          <Button
            ref={customCommandToggleRef}
            variant="contained"
            startIcon={<CodeIcon />}
            onClick={showCustomCommand ? closeCustomCommand : () => setShowCustomCommand(true)}
            color="secondary"
            disabled={envProblem !== null}
          >
            {showCustomCommand ? 'Hide' : 'Custom Command'}
          </Button>
        </Box>
      </Box>

      {envProblem && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          Nothing can be executed: {envProblem}
        </Alert>
      )}

      {error && !loadErrorDismissed && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setLoadErrorDismissed(true)}>
          {error}
        </Alert>
      )}

      {showCustomCommand && (
        <CustomCommand
          ref={customCommandRef}
          starting={startingName === CUSTOM_COMMAND_NAME}
          blockedReason={envProblem ?? blockedReason}
          onExecute={(command) => run(CUSTOM_COMMAND_NAME, command)}
          onClose={closeCustomCommand}
        />
      )}

      {banner && (
        <Alert severity={banner.type} sx={{ mb: 2 }} onClose={dismissBanner}>
          {banner.text}
        </Alert>
      )}

      <CurrentExecution
        lastJobStatus={lastJobStatus}
        runtimeNowMs={runtimeNowMs}
        eventLogs={eventLogs}
        terminalPulseOn={terminalPulseOn}
        statusPulseOn={statusPulseOn}
        sseConnected={sseConnected}
        currentJobId={currentJobId}
        isTerminal={isTerminal}
        sseLastError={sseLastError}
        reconnectCount={reconnectCount}
        jobCommandText={jobCommand}
        jobTitleText={jobTitle}
        copyText={copy}
        isRunning={isRunning}
      />

      {(currentJobId || eventLogs.length > 0 || lastJobStatus) && (
        <ExecutionLogs
          sseConnected={sseConnected}
          showStreamIssueChip={showStreamIssueChip}
          reconnectCount={reconnectCount}
          showEventLogs={showEventLogs}
          statusPulseOn={statusPulseOn}
          maxExecutionLogLines={runner.maxExecutionLogLines}
          eventLogs={eventLogs}
          firstLogLineNumber={runner.firstLogLineNumber}
          clearEventLogs={runner.clearEventLogs}
          onFollowingChange={runner.setLogFollowed}
          resetBlocked={submitting}
          onReset={() => {
            reset();
            setShowEventLogs(false);
          }}
          onToggle={() => setShowEventLogs((shown) => !shown)}
        />
      )}

      {SECTIONS.map(({ category, title, color }) => (
        <ScriptSection
          key={category}
          title={title}
          color={color}
          scripts={scripts.filter((script) => script.category === category)}
          startingName={startingName}
          copiedCommand={copiedText}
          blockedReason={envProblem ?? blockedReason}
          onCopy={(script) => void copy(script.command)}
          onExecute={(script) => void run(script.name, script.command)}
        />
      ))}

      {scripts.length === 0 && (
        <Box sx={{ textAlign: 'center', py: 4 }}>
          <Typography variant="body1" color="textSecondary">
            No scripts found with required prefixes ([build-img], [multi-cont], [single-cont],
            [test])
          </Typography>
        </Box>
      )}
    </Box>
  );
}
