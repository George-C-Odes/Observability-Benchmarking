'use client';

import type { ReactNode } from 'react';
import { Box, Card, CardContent, Chip, CircularProgress, Typography } from '@mui/material';
import CachedIcon from '@mui/icons-material/Cached';
import CancelIcon from '@mui/icons-material/Cancel';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlineOutlined';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import RefreshIcon from '@mui/icons-material/Refresh';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import StopCircleIcon from '@mui/icons-material/StopCircle';
import { buildDockerControlCommand, type DockerControlAction } from '@/lib/dockerComposeControl';
import { isActionSupported, type ServiceActionRequest } from '@/lib/serviceAction';
import type { ServiceHealth } from '@/lib/serviceHealthModel';
import { CodeBlock, Disclosure } from '@/app/components/ui/Disclosure';
import { ActionButton } from './ActionButton';
import { DataRow } from './DataRow';

const STATUS: Record<
  ServiceHealth['status'],
  { label: string; color: 'success' | 'error' | 'warning'; icon: ReactNode }
> = {
  up: { label: 'UP', color: 'success', icon: <CheckCircleIcon color="success" /> },
  down: { label: 'DOWN', color: 'error', icon: <CancelIcon color="error" /> },
  pending: { label: 'PENDING', color: 'warning', icon: <CircularProgress size={20} /> },
};

const ACTIONS: Record<DockerControlAction, { label: string; icon: ReactNode }> = {
  start: { label: 'Start', icon: <PlayArrowIcon color="primary" /> },
  restart: { label: 'Restart', icon: <RestartAltIcon color="primary" /> },
  stop: { label: 'Stop', icon: <StopCircleIcon color="error" /> },
  recreate: { label: 'Recreate', icon: <CachedIcon color="warning" /> },
  delete: { label: 'Delete', icon: <DeleteOutlineIcon color="error" /> },
};

const ACTIONS_BY_STATUS: Record<ServiceHealth['status'], readonly DockerControlAction[]> = {
  up: ['restart', 'stop', 'recreate', 'delete'],
  down: ['start'],
  pending: [],
};

const NARROW_CARD = '@container (max-width: 440px)';

const cardId = (service: string) => `service-card-${service}`;

/** Action buttons go away with the status they belong to, so focus moves to their card. */
export function focusCard(service: string) {
  document.getElementById(cardId(service))?.focus({ preventScroll: true });
}

export function isFocusInCard(service: string): boolean {
  return document.getElementById(cardId(service))?.contains(document.activeElement) ?? false;
}

type ServiceCardProps = {
  service: ServiceHealth;
  refreshing: boolean;
  /** Whether an action on this service is under way. */
  acting: boolean;
  actionsEnabled: boolean;
  onRefresh: () => void;
  onAction: (request: ServiceActionRequest) => void;
};

export function ServiceCard({
  service: { name, status, baseUrl, responseTime, error, body },
  refreshing,
  acting,
  actionsEnabled,
  onRefresh,
  onAction,
}: ServiceCardProps) {
  const busy = refreshing || acting;
  const actions = ACTIONS_BY_STATUS[status].filter((action) =>
    isActionSupported({ service: name, action }),
  );

  return (
    <Card
      id={cardId(name)}
      component="article"
      aria-label={name}
      tabIndex={-1}
      // A container, so that the actions can move below the data when the card is narrow.
      sx={{ px: 1.5, containerType: 'inline-size' }}
    >
      <CardContent
        sx={{
          pb: 1,
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) max-content',
          columnGap: 2,
          rowGap: 1,
          alignItems: 'start',
          [NARROW_CARD]: { gridTemplateColumns: 'minmax(0, 1fr)' },
        }}
      >
        <Box sx={{ minWidth: 0 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            {STATUS[status].icon}
            <Typography
              variant="subtitle1"
              component="div"
              sx={{ minWidth: 0, overflowWrap: 'anywhere', lineHeight: 1.2 }}
            >
              {name}
            </Typography>
          </Box>

          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, my: 0.5 }}>
            <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 700 }}>
              Status
            </Typography>
            <Chip label={STATUS[status].label} color={STATUS[status].color} size="small" />
          </Box>

          {baseUrl && <DataRow label="Base URL">{baseUrl}</DataRow>}
          {responseTime !== undefined && <DataRow label="Response">{responseTime}ms</DataRow>}
          {error && (
            <DataRow label="Error" color="error.text">
              {error}
            </DataRow>
          )}
          {body !== undefined && (
            <Disclosure summary="Response body">
              <CodeBlock>
                {typeof body === 'string' ? body : JSON.stringify(body, null, 2)}
              </CodeBlock>
            </Disclosure>
          )}
        </Box>

        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: 'minmax(112px, 1fr)',
            [NARROW_CARD]: { gridTemplateColumns: 'repeat(auto-fill, minmax(100px, 1fr))' },
          }}
        >
          <ActionButton
            label="Refresh"
            service={name}
            command={`/api/health?service=${encodeURIComponent(name)}`}
            onClick={onRefresh}
            busy={busy}
            icon={
              refreshing ? (
                <CircularProgress size={18} aria-hidden />
              ) : (
                <RefreshIcon color="primary" />
              )
            }
          />
          {actions.map((action) => (
            <ActionButton
              key={action}
              {...ACTIONS[action]}
              service={name}
              command={buildDockerControlCommand({ service: name, action })}
              onClick={() => onAction({ service: name, action })}
              disabled={busy || !actionsEnabled}
            />
          ))}
        </Box>

        {!actionsEnabled && actions.length > 0 && (
          <Typography variant="caption" color="textSecondary" sx={{ gridColumn: '1 / -1' }}>
            Actions are turned off for this service.
          </Typography>
        )}
      </CardContent>
    </Card>
  );
}
