'use client';

import { Button, CircularProgress, type ButtonProps } from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';

type ReloadButtonProps = Omit<ButtonProps, 'startIcon' | 'onClick'> & {
  busy: boolean;
  onClick: () => void;
};

/**
 * Reloads what is on the page. While busy it ignores clicks but is not `disabled`, because
 * disabling a button takes the keyboard focus away from it.
 */
export function ReloadButton({ busy, onClick, children, ...props }: ReloadButtonProps) {
  return (
    <Button
      {...props}
      startIcon={
        busy ? <CircularProgress size={18} color="inherit" aria-hidden /> : <RefreshIcon />
      }
      aria-disabled={busy || undefined}
      onClick={busy ? undefined : onClick}
    >
      {children}
    </Button>
  );
}
