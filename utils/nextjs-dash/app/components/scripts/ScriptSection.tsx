'use client';

import { Box, Typography } from '@mui/material';
import type { Script } from '@/app/hooks/useScripts';
import { ScriptCard } from './ScriptCard';

type ScriptSectionProps = {
  title: string;
  color: 'primary' | 'secondary' | 'info' | 'success';
  scripts: Script[];
  /** The script that is being submitted. */
  startingName: string | null;
  copiedCommand: string | null;
  /** Why nothing can be started right now. */
  blockedReason: string | null;
  onCopy: (script: Script) => void;
  onExecute: (script: Script) => void;
};

export function ScriptSection({
  title,
  color,
  scripts,
  startingName,
  copiedCommand,
  blockedReason,
  onCopy,
  onExecute,
}: ScriptSectionProps) {
  if (!scripts.length) return null;

  return (
    <>
      <Typography variant="h6" gutterBottom sx={{ mt: 3 }}>
        {title}
      </Typography>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(3, 1fr)' },
          gap: 2,
          mb: 3,
        }}
      >
        {scripts.map((script) => (
          <ScriptCard
            key={script.name}
            script={script}
            color={color}
            starting={startingName === script.name}
            copied={copiedCommand === script.command}
            blockedReason={blockedReason}
            onCopy={() => onCopy(script)}
            onExecute={() => onExecute(script)}
          />
        ))}
      </Box>
    </>
  );
}
