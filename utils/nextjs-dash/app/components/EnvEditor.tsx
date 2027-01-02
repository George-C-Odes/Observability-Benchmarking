'use client';

import { Alert, Box, Divider, Stack, TextField, Typography } from '@mui/material';
import SaveIcon from '@mui/icons-material/Save';
import TuneIcon from '@mui/icons-material/Tune';
import { applyEnvVariables, ENV_FILE, type EnvVariable, HIDDEN_VALUE } from '@/lib/envFile';
import { BusyButton } from '@/app/components/ui/BusyButton';
import { PageLoading } from '@/app/components/ui/PageLoading';
import { ReloadFileButton } from '@/app/components/ui/ReloadFileButton';
import { useEditableFile } from '@/app/hooks/useEditableFile';

function VariableField({
  variable: { key, value, comment },
  onChange,
}: {
  variable: EnvVariable;
  onChange: (value: string) => void;
}) {
  return (
    <Box>
      {comment && (
        <Typography variant="caption" color="textSecondary" sx={{ display: 'block', mb: 0.5 }}>
          {comment}
        </Typography>
      )}
      <TextField
        fullWidth
        label={key}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        size="small"
        disabled={comment.includes('FYI')}
        helperText={value === HIDDEN_VALUE && 'Hidden. Replace it completely to set a new value.'}
      />
    </Box>
  );
}

export default function EnvEditor() {
  const { saved, draft, setDraft, loading, reloading, saving, message, ...file } =
    useEditableFile(ENV_FILE);

  if (loading) return <PageLoading />;

  const content = saved === null || !draft ? null : applyEnvVariables(saved, draft);

  const save = () => {
    if (content !== null) void file.save(content, 'Environment file saved successfully!');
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
          onClick={save}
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
