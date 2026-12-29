'use client';

import { useState, type Ref } from 'react';
import { Box, Button, Card, CardContent, TextField, Tooltip, Typography } from '@mui/material';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import { BusyButton } from '@/app/components/ui/BusyButton';

type CustomCommandProps = {
  ref?: Ref<HTMLDivElement>;
  /** Whether this command is being submitted. */
  starting: boolean;
  /** Why nothing can be started right now. */
  blockedReason: string | null;
  /** Resolves to whether the command was accepted. A rejected one stays, to be corrected. */
  onExecute: (command: string) => Promise<boolean>;
  onClose: () => void;
};

export function CustomCommand({
  ref,
  starting,
  blockedReason,
  onExecute,
  onClose,
}: CustomCommandProps) {
  const [command, setCommand] = useState('');

  const execute = async () => {
    if (await onExecute(command)) onClose();
  };

  return (
    <Card
      ref={ref}
      sx={{
        mb: 3,
        bgcolor: 'background.paper',
        border: '2px solid',
        borderColor: 'secondary.main',
      }}
    >
      <CardContent>
        <Typography variant="h6" gutterBottom>
          Execute Custom Command
        </Typography>
        <Typography variant="body2" color="textSecondary" sx={{ mb: 2 }}>
          Enter any docker compose command to execute through the orchestrator
        </Typography>
        <TextField
          fullWidth
          multiline
          rows={3}
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          placeholder="e.g., docker compose --project-directory compose ps"
          slotProps={{ htmlInput: { 'aria-label': 'Custom command' } }}
          disabled={blockedReason !== null}
          sx={{ mb: 2 }}
        />
        <Box sx={{ display: 'flex', gap: 2 }}>
          <Tooltip title={starting ? '' : (blockedReason ?? '')} describeChild arrow>
            <BusyButton
              variant="contained"
              startIcon={<PlayArrowIcon />}
              busy={starting}
              blocked={blockedReason !== null || !command.trim()}
              onClick={() => void execute()}
            >
              Execute
            </BusyButton>
          </Tooltip>
          <Button variant="outlined" onClick={onClose}>
            Cancel
          </Button>
        </Box>
      </CardContent>
    </Card>
  );
}
