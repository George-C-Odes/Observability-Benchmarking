'use client';

import type { ReactNode } from 'react';
import { Button, Tooltip } from '@mui/material';
import { CodeBlock } from '@/app/components/ui/Disclosure';
import { TOUCH } from '@/app/media';

type ActionButtonProps = {
  label: string;
  /** Part of the button's name, since every card has the same actions. */
  service: string;
  icon: ReactNode;
  /** What the button does, shown while it is hovered or focused. */
  command: string;
  onClick: () => void;
  disabled?: boolean;
  /** Ignores clicks without `disabled`, which would take the keyboard focus from the button. */
  busy?: boolean;
};

export function ActionButton({
  label,
  service,
  icon,
  command,
  onClick,
  disabled,
  busy,
}: ActionButtonProps) {
  return (
    <Tooltip
      disableInteractive
      placement="left"
      title={<CodeBlock>{command}</CodeBlock>}
      slotProps={{ tooltip: { sx: { p: 0.5, bgcolor: 'background.paper', boxShadow: 4 } } }}
    >
      {/* A disabled button has no hover events of its own. */}
      <span>
        <Button
          size="small"
          color="inherit"
          fullWidth
          startIcon={icon}
          aria-label={`${label} ${service}`}
          onClick={busy ? undefined : onClick}
          disabled={disabled}
          aria-disabled={busy || undefined}
          sx={{
            minHeight: 36,
            justifyContent: 'flex-start',
            opacity: busy ? 0.6 : undefined,
            [TOUCH]: { minHeight: 44 },
          }}
        >
          {label}
        </Button>
      </span>
    </Tooltip>
  );
}
