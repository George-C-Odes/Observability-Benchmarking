'use client';

import React from 'react';
import { Box, IconButton, Tooltip, Typography } from '@mui/material';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';

interface ActionRowProps {
  label: string;
  /** Part of the button's name, since every card has the same actions. */
  service: string;
  tooltipCommand: string;
  onClick: () => void;
  disabled?: boolean;
  /** Ignores clicks without `disabled`, which would take the keyboard focus from the button. */
  busy?: boolean;
  icon: React.ReactNode;
  disabledReason?: string;
  kind?: 'refresh' | 'normal';
}

/**
 * A single action row inside a ServiceHealth card.
 *
 * Extracted from ServiceHealth.tsx so it is:
 *  1. Defined once at module scope (not re-created every render).
 *  2. Wrapped with React.memo to skip re-renders when props are unchanged.
 */
export const ActionRow = React.memo(function ActionRow(props: ActionRowProps) {
  const isRefresh = props.kind === 'refresh';
  const inactive = props.disabled || props.busy;

  const tooltip = (
    <Box component="pre" sx={{ m: 0, whiteSpace: 'pre-wrap' }}>
      {props.tooltipCommand}
      {props.disabledReason ? `\n\n⚠ ${props.disabledReason}` : ''}
    </Box>
  );

  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 1,
        minHeight: 22,
        ...(isRefresh
          ? {
              borderRadius: 1,
              px: 0.5,
              py: 0.25,
              backgroundColor: 'rgba(25, 118, 210, 0.06)',
            }
          : undefined),
      }}
    >
      <Typography
        variant="caption"
        sx={{
          width: 64,
          color: inactive ? 'text.disabled' : isRefresh ? 'primary.main' : 'text.secondary',
          fontWeight: isRefresh ? 800 : 600,
          lineHeight: 1.2,
        }}
      >
        {props.label}
      </Typography>
      <Tooltip disableInteractive placement="left" title={tooltip}>
        <span>
          <IconButton
            aria-label={`${props.label} ${props.service}`}
            type="button"
            size="small"
            sx={{
              width: 28,
              height: 28,
              p: 0.5,
              color: props.busy ? 'action.disabled' : undefined,
            }}
            onClick={props.busy ? undefined : props.onClick}
            disabled={props.disabled}
            aria-disabled={props.busy || undefined}
          >
            {props.icon}
          </IconButton>
        </span>
      </Tooltip>
      {props.disabledReason && (
        <Tooltip title={props.disabledReason}>
          <WarningAmberIcon fontSize="small" sx={{ color: 'warning.main', opacity: 0.9 }} />
        </Tooltip>
      )}
    </Box>
  );
});
