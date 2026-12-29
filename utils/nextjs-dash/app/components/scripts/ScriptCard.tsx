'use client';

import {
  Box,
  Card,
  CardActions,
  CardContent,
  IconButton,
  Tooltip,
  Typography,
} from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import TerminalIcon from '@mui/icons-material/Terminal';
import { BusyButton } from '@/app/components/ui/BusyButton';
import { CodeBlock, Disclosure } from '@/app/components/ui/Disclosure';
import type { Script } from '@/app/hooks/useScripts';

type ScriptCardProps = {
  script: Script;
  color: 'primary' | 'secondary' | 'info' | 'success';
  /** Whether this script is being submitted. */
  starting: boolean;
  copied: boolean;
  /** Why nothing can be started right now. */
  blockedReason: string | null;
  onCopy: () => void;
  onExecute: () => void;
};

export function ScriptCard({
  script,
  color,
  starting,
  copied,
  blockedReason,
  onCopy,
  onExecute,
}: ScriptCardProps) {
  const executeText = starting ? 'Executing...' : 'Execute';

  return (
    <Card sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <CardContent sx={{ flexGrow: 1 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center' }}>
            <TerminalIcon color={color} sx={{ mr: 1 }} />
            <Typography variant="h6" component="div" sx={{ fontSize: '0.95rem' }}>
              {script.name}
            </Typography>
          </Box>
          <Tooltip title={copied ? 'Copied!' : 'Copy command'} arrow>
            <IconButton
              aria-label={`${copied ? 'Copied' : 'Copy'} command for ${script.name}`}
              size="small"
              onClick={onCopy}
              sx={{ ml: 1 }}
            >
              <ContentCopyIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        </Box>
        <Typography variant="body2" color="textSecondary" sx={{ mb: 1 }}>
          {script.description}
        </Typography>
        <Disclosure summary="Show command">
          <CodeBlock>{script.command}</CodeBlock>
        </Disclosure>
      </CardContent>
      <CardActions>
        <Tooltip title={starting ? '' : (blockedReason ?? '')} describeChild arrow>
          <BusyButton
            size="small"
            variant="contained"
            startIcon={<PlayArrowIcon />}
            busy={starting}
            blocked={blockedReason !== null}
            onClick={onExecute}
            aria-label={`${executeText} ${script.name}`}
            fullWidth
          >
            {executeText}
          </BusyButton>
        </Tooltip>
      </CardActions>
    </Card>
  );
}
