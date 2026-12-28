'use client';

import { Button, CircularProgress, type ButtonProps } from '@mui/material';

const BLOCKED_COLORS = {
  color: 'action.disabled',
  bgcolor: 'action.disabledBackground',
  boxShadow: 'none',
  transform: 'none',
};

export type BusyButtonProps = Omit<ButtonProps, 'onClick'> & {
  /** Its own request is running. Shows a spinner and ignores clicks. */
  busy?: boolean;
  /** Clicking makes no sense right now. Looks disabled and ignores clicks. */
  blocked?: boolean;
  onClick: () => void;
};

/**
 * A button that starts a request. Use `busy` and `blocked` for states that its own click can
 * lead to: `disabled` would take the keyboard focus away from it.
 */
export function BusyButton({
  busy = false,
  blocked = false,
  onClick,
  startIcon,
  sx,
  ...props
}: BusyButtonProps) {
  const inactive = busy || blocked;
  return (
    <Button
      {...props}
      startIcon={busy ? <CircularProgress size={18} color="inherit" aria-hidden /> : startIcon}
      aria-disabled={inactive || undefined}
      onClick={inactive ? undefined : onClick}
      sx={[
        blocked && !busy && { '&, &:hover': BLOCKED_COLORS },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    />
  );
}
