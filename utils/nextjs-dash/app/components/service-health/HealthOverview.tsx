'use client';

import type { ReactElement } from 'react';
import { Box, Card, CardContent, Chip, Divider, Typography } from '@mui/material';
import AccessTimeIcon from '@mui/icons-material/AccessTime';
import AppsIcon from '@mui/icons-material/Apps';
import BoltIcon from '@mui/icons-material/Bolt';
import CancelIcon from '@mui/icons-material/Cancel';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import PendingIcon from '@mui/icons-material/Pending';
import SummarizeIcon from '@mui/icons-material/Summarize';
import { MOTION_OK } from '@/app/media';
import { useTimedPulse } from '@/app/hooks/useTimedPulse';
import type { StatusCounts } from '@/lib/serviceHealthModel';
import { LastUpdated } from './LastUpdated';

const MONOSPACE =
  'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';

function CountChip({
  name,
  count,
  icon,
  color,
}: {
  name: keyof StatusCounts;
  count: number;
  icon: ReactElement;
  /** Omit it for a neutral chip. */
  color?: 'success' | 'error' | 'warning';
}) {
  return (
    <Chip
      icon={icon}
      color={color}
      variant={color ? 'filled' : 'outlined'}
      data-testid={`overview-${name}`}
      sx={{
        justifyContent: 'flex-start',
        maxWidth: '5cm',
        width: '100%',
        '& .MuiChip-label': { width: '100%' },
      }}
      label={
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: '68px 10px 42px', sm: '84px 10px 44px' },
            alignItems: 'center',
            columnGap: 0.75,
          }}
        >
          <Typography
            component="span"
            variant="caption"
            sx={{ fontWeight: 900, letterSpacing: 0.7 }}
          >
            {name.toUpperCase()}
          </Typography>
          <Typography component="span" variant="caption" sx={{ textAlign: 'center' }}>
            :
          </Typography>
          <Typography
            component="span"
            variant="body2"
            sx={{ fontWeight: 900, fontFamily: MONOSPACE, textAlign: 'right', px: 0.75, py: 0.25 }}
          >
            {count}
          </Typography>
        </Box>
      }
    />
  );
}

export function HealthOverview({
  counts,
  lastUpdatedAt,
}: {
  counts: StatusCounts;
  lastUpdatedAt: Date | null;
}) {
  const countsKey = Object.values(counts).join('-');
  const countsPulseOn = useTimedPulse(countsKey, 700);
  const updatedFlashOn = useTimedPulse(lastUpdatedAt, 900);

  return (
    <Card
      sx={{
        mb: 2,
        border: '1px solid',
        borderColor: 'divider',
        boxShadow: countsPulseOn ? 6 : 1,
        transition: 'box-shadow 250ms ease',
      }}
    >
      <CardContent
        sx={{
          pb: 2,
          '@keyframes overviewPulse': {
            '0%': { transform: 'scale(1)', opacity: 0.95 },
            '45%': { transform: 'scale(1.01)', opacity: 1 },
            '100%': { transform: 'scale(1)', opacity: 1 },
          },
          '@keyframes updatedFlash': {
            '0%': { backgroundColor: 'rgba(255, 214, 0, 0.0)' },
            '35%': { backgroundColor: 'rgba(255, 214, 0, 0.18)' },
            '100%': { backgroundColor: 'rgba(255, 214, 0, 0.0)' },
          },
        }}
      >
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 2,
            flexWrap: 'wrap',
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <AppsIcon color="primary" />
            <Typography variant="h6">Overview</Typography>
          </Box>

          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 1,
              px: 1,
              py: 0.5,
              borderRadius: 1,
              animation: updatedFlashOn ? 'updatedFlash 900ms ease-in-out' : 'none',
            }}
          >
            <AccessTimeIcon fontSize="small" color="action" />
            <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 700 }}>
              Last updated
            </Typography>
            <Typography
              variant="caption"
              sx={{ fontFamily: MONOSPACE, fontWeight: 700 }}
              data-testid="overview-last-updated"
            >
              {lastUpdatedAt ? (
                <LastUpdated key={lastUpdatedAt.getTime()} updatedAt={lastUpdatedAt} />
              ) : (
                '—'
              )}
            </Typography>
            {countsPulseOn && <BoltIcon fontSize="small" color="warning" />}
          </Box>
        </Box>

        <Divider sx={{ my: 1.5 }} />

        <Box
          key={countsKey}
          sx={{
            display: 'grid',
            gridTemplateColumns: {
              xs: '1fr',
              sm: 'repeat(2, max-content)',
              md: 'repeat(4, max-content)',
            },
            gap: { xs: 1, sm: 1.25, md: 1.5 },
            alignItems: 'center',
            [MOTION_OK]: {
              animation: countsPulseOn ? 'overviewPulse 650ms ease-in-out' : 'none',
            },
          }}
        >
          <CountChip name="up" count={counts.up} icon={<CheckCircleIcon />} color="success" />
          <CountChip name="down" count={counts.down} icon={<CancelIcon />} color="error" />
          <CountChip name="pending" count={counts.pending} icon={<PendingIcon />} color="warning" />
          <CountChip name="total" count={counts.total} icon={<SummarizeIcon />} />
        </Box>
      </CardContent>
    </Card>
  );
}
