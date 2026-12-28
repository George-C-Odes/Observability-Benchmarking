'use client';

import { useState, useEffect, useCallback } from 'react';
import { Box, TextField, Typography, Alert, CircularProgress, Stack, Divider } from '@mui/material';
import SaveIcon from '@mui/icons-material/Save';
import TuneIcon from '@mui/icons-material/Tune';
import { apiErrorReason, withReason } from '@/lib/apiError';
import { createClientLogger } from '@/lib/clientLogger';
import { notifyEnvFileSaved } from '@/lib/envFileChanges';
import { BusyButton } from '@/app/components/ui/BusyButton';
import { InwardPulse } from '@/app/components/ui/InwardPulse';
import { ReloadButton } from '@/app/components/ui/ReloadButton';
import { useTimedPulse } from '@/app/hooks/useTimedPulse';

const clientLogger = createClientLogger('EnvEditor');

type EnvVariable = {
  key: string;
  value: string;
  comment?: string;
};

function parseEnvContent(content: string): EnvVariable[] {
  // Note: This project uses YAML-style "KEY: VALUE" format, not standard "KEY=VALUE"
  const lines = content.split('\n');
  const variables: EnvVariable[] = [];
  let currentComment = '';

  lines.forEach((line) => {
    const trimmed = line.trim();

    if (trimmed.startsWith('#')) {
      currentComment = trimmed.substring(1).trim();
    } else if (trimmed.includes(':')) {
      const [key, ...valueParts] = trimmed.split(':');
      const value = valueParts.join(':').trim();
      variables.push({
        key: key.trim(),
        value,
        comment: currentComment,
      });
      currentComment = '';
    } else if (trimmed === '') {
      currentComment = '';
    }
  });

  return variables;
}

/** The file as last loaded or saved. The version lets the orchestrator refuse a stale save. */
type EnvFile = { content: string; version?: string };

async function readEnvFile(): Promise<EnvFile> {
  const response = await fetch('/api/env', {
    method: 'GET',
    headers: {
      Accept: 'application/json',
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to load environment file (HTTP ${response.status})`);
  }

  const { content, version } = (await response.json()) as Partial<EnvFile>;
  return { content: typeof content === 'string' ? content : '', version };
}

export default function EnvEditor() {
  const [envFile, setEnvFile] = useState<EnvFile | null>(null);
  const [envVariables, setEnvVariables] = useState<EnvVariable[]>([]);
  const [loading, setLoading] = useState(true);
  const [reloading, setReloading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const fetchEnvFile = useCallback(async () => {
    setReloading(true);
    setMessage(null);
    try {
      const file = await readEnvFile();
      setEnvFile(file);
      setEnvVariables(parseEnvContent(file.content));
    } catch (error) {
      setMessage({ type: 'error', text: 'Failed to load environment file' });
      clientLogger.error('Failed to load env file', error);
    } finally {
      setReloading(false);
    }
  }, []);

  const handleVariableChange = (index: number, newValue: string) => {
    setEnvVariables((prev) =>
      prev.map((variable, i) => (i === index ? { ...variable, value: newValue } : variable)),
    );
  };

  const handleSave = async () => {
    if (!envFile) return;
    setSaving(true);
    setMessage(null);
    try {
      // Reconstruct the env file content
      const lines = envFile.content.split('\n');
      const newLines = lines.map((line) => {
        const trimmed = line.trim();
        if (trimmed.includes(':')) {
          const [key] = trimmed.split(':');
          const variable = envVariables.find((v) => v.key === key.trim());
          if (variable) {
            return `${variable.key}: ${variable.value}`;
          }
        }
        return line;
      });

      const newContent = newLines.join('\n');

      const response = await fetch('/api/env', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ content: newContent, version: envFile.version }),
      });

      if (!response.ok) {
        const bodyText = await response.text().catch(() => '');
        clientLogger.error('Failed to save env file', { status: response.status, bodyText });
        setMessage({
          type: 'error',
          text: withReason('Failed to save environment file', apiErrorReason(bodyText)),
        });
        return;
      }

      const saved = (await response.json().catch(() => null)) as { version?: string } | null;
      setMessage({ type: 'success', text: 'Environment file saved successfully!' });
      // Without a new version, keep the old one: a needless refusal is safer than no check.
      setEnvFile({ content: newContent, version: saved?.version ?? envFile.version });
      notifyEnvFileSaved();
    } catch (error) {
      setMessage({ type: 'error', text: 'Failed to save environment file' });
      clientLogger.error('Failed to save env file', error);
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    let cancelled = false;

    const loadInitialEnvFile = async () => {
      try {
        const file = await readEnvFile();
        if (cancelled) return;

        setEnvFile(file);
        setEnvVariables(parseEnvContent(file.content));
      } catch (error) {
        if (cancelled) return;
        setMessage({ type: 'error', text: 'Failed to load environment file' });
        clientLogger.error('Failed to load env file', error);
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void loadInitialEnvFile();

    return () => {
      cancelled = true;
    };
  }, []);

  const hostRepoVar = envVariables.find((v) => v.key === 'HOST_REPO');
  const hostRepoExists = Boolean(hostRepoVar);
  const hostRepoEmpty = hostRepoVar?.value.trim() === '';

  // Only pulse if HOST_REPO exists as a key but is empty.
  const { on: hostRepoPulseOn } = useTimedPulse({
    durationMs: 1200,
    trigger: hostRepoEmpty ? 'EMPTY' : 'OK',
    allowFalsy: true,
  });

  if (loading) {
    return (
      <Box
        sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '300px' }}
      >
        <CircularProgress />
      </Box>
    );
  }

  return (
    <Box>
      <Typography variant="h5" gutterBottom sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <TuneIcon /> Environment Configuration Editor
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Edit the configuration values of the compose/.env file
      </Typography>

      {message && (
        <Alert severity={message.type} sx={{ mb: 2 }} onClose={() => setMessage(null)}>
          {message.text}
        </Alert>
      )}

      {/* Inert while reloading, which would discard anything typed meanwhile. */}
      <Stack spacing={2} sx={{ mb: 3 }} inert={reloading}>
        {envVariables.map((variable, index) => {
          const isReadOnly =
            typeof variable.comment === 'string' && variable.comment.includes('FYI');
          const isHostRepo = variable.key === 'HOST_REPO';
          const shouldWarn = isHostRepo && hostRepoExists && hostRepoEmpty;

          return (
            <Box key={index} sx={isHostRepo ? { position: 'relative' } : undefined}>
              {variable.comment && (
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: 'block', mb: 0.5 }}
                >
                  {variable.comment}
                </Typography>
              )}

              {isHostRepo && hostRepoExists && (
                <InwardPulse
                  active={hostRepoPulseOn}
                  color="#ed6c02"
                  inset={10}
                  borderRadius={10}
                  durationMs={1100}
                />
              )}

              <TextField
                fullWidth
                label={variable.key}
                value={variable.value}
                onChange={(e) => handleVariableChange(index, e.target.value)}
                variant="outlined"
                size="small"
                disabled={isReadOnly}
                error={Boolean(shouldWarn)}
                helperText={shouldWarn ? 'HOST_REPO not set in .env' : undefined}
              />
            </Box>
          );
        })}
      </Stack>

      <Divider sx={{ my: 3 }} />

      <Stack direction="row" spacing={2}>
        <BusyButton
          variant="contained"
          startIcon={<SaveIcon />}
          busy={saving}
          onClick={() => void handleSave()}
          disabled={reloading || !envFile}
        >
          Save Changes
        </BusyButton>
        <ReloadButton
          variant="outlined"
          busy={reloading}
          onClick={() => void fetchEnvFile()}
          disabled={saving}
        >
          Reload
        </ReloadButton>
      </Stack>
    </Box>
  );
}
