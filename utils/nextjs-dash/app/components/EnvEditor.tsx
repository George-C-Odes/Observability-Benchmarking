'use client';

import { Alert, Box, Divider, Stack, TextField, Typography } from '@mui/material';
import SaveIcon from '@mui/icons-material/Save';
import TuneIcon from '@mui/icons-material/Tune';
import { applyEnvVariables, ENV_FILE, type EnvVariable } from '@/lib/envFile';
import { notifyEnvFileSaved } from '@/lib/envFileChanges';
import { BusyButton } from '@/app/components/ui/BusyButton';
import { InwardPulse } from '@/app/components/ui/InwardPulse';
import { PageLoading } from '@/app/components/ui/PageLoading';
import { ReloadFileButton } from '@/app/components/ui/ReloadFileButton';
import { useEditableFile } from '@/app/hooks/useEditableFile';
import { useTimedPulse } from '@/app/hooks/useTimedPulse';

const isMissingHostRepo = ({ key, value }: EnvVariable) => key === 'HOST_REPO' && !value.trim();

function VariableField({
  variable,
  pulsing,
  onChange,
}: {
  variable: EnvVariable;
  /** Draws attention to the field. */
  pulsing: boolean;
  onChange: (value: string) => void;
}) {
  const { key, value, comment } = variable;
  const hostRepoMissing = isMissingHostRepo(variable);

  return (
    <Box sx={{ position: 'relative' }}>
      {comment && (
        <Typography variant="caption" color="textSecondary" sx={{ display: 'block', mb: 0.5 }}>
          {comment}
        </Typography>
      )}
      {hostRepoMissing && (
        <InwardPulse
          active={pulsing}
          color="#ed6c02"
          inset={10}
          borderRadius={10}
          durationMs={1100}
        />
      )}
      <TextField
        fullWidth
        label={key}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        size="small"
        disabled={comment.includes('FYI')}
        error={hostRepoMissing}
        helperText={hostRepoMissing ? 'HOST_REPO not set in .env' : undefined}
      />
    </Box>
  );
}

export default function EnvEditor() {
  const { saved, draft, setDraft, loading, reloading, saving, message, ...file } =
    useEditableFile(ENV_FILE);
  // Here rather than in the field, so that it also shows when the file is loaded.
  const hostRepoPulseOn = useTimedPulse(draft?.some(isMissingHostRepo) || null, 1200);

  if (loading) return <PageLoading />;

  const content = saved === null || !draft ? null : applyEnvVariables(saved, draft);

  const save = async () => {
    if (content === null) return;
    if (await file.save(content, 'Environment file saved successfully!')) notifyEnvFileSaved();
  };

  return (
    <Box>
      <Typography variant="h5" gutterBottom sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <TuneIcon /> Environment Configuration Editor
      </Typography>
      <Typography variant="body2" color="textSecondary" sx={{ mb: 2 }}>
        Edit the configuration values of the compose/.env file
      </Typography>

      {message && (
        <Alert severity={message.type} sx={{ mb: 2 }} onClose={file.dismissMessage}>
          {message.text}
        </Alert>
      )}

      {/* Inert while reloading, which would discard anything typed meanwhile. */}
      <Stack spacing={2} sx={{ mb: 3 }} inert={reloading}>
        {draft?.map((variable, index) => (
          <VariableField
            // By position, so that the fields stay when a reload moves lines around.
            key={index}
            variable={variable}
            pulsing={hostRepoPulseOn}
            onChange={(value) =>
              setDraft((variables) => variables.map((v, i) => (i === index ? { ...v, value } : v)))
            }
          />
        ))}
      </Stack>

      <Divider sx={{ my: 3 }} />

      <Stack direction="row" spacing={2}>
        <BusyButton
          variant="contained"
          startIcon={<SaveIcon />}
          busy={saving}
          onClick={() => void save()}
          disabled={reloading || content === null}
        >
          Save Changes
        </BusyButton>
        <ReloadFileButton
          busy={reloading}
          disabled={saving}
          dirty={content !== saved}
          onReload={() => void file.reload()}
        />
      </Stack>
    </Box>
  );
}
