'use client';

import { Fragment, useState } from 'react';
import { Alert, Box, Typography } from '@mui/material';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafety';
import { needsConfirmation, type ServiceActionRequest } from '@/lib/serviceAction';
import { groupServices } from '@/lib/serviceHealthModel';
import { useServiceHealth } from '@/app/hooks/useServiceHealth';
import { ConfirmActionDialog } from './service-health/ConfirmActionDialog';
import { HealthOverview } from './service-health/HealthOverview';
import { focusCard, isFocusInCard, ServiceCard } from './service-health/ServiceCard';
import { PageLoading } from './ui/PageLoading';
import { ReloadButton } from './ui/ReloadButton';

export default function ServiceHealth() {
  const {
    services,
    statusCounts,
    lastUpdatedAt,
    loading,
    refreshingAll,
    refreshing,
    acting,
    actionsEnabled,
    message,
    dismissMessage,
    fetchAllServices,
    refreshService,
    submitDockerControl,
  } = useServiceHealth();
  const [confirming, setConfirming] = useState<ServiceActionRequest | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const requestAction = (request: ServiceActionRequest) => {
    if (needsConfirmation(request)) {
      setConfirming(request);
      setConfirmOpen(true);
      return;
    }
    void submitDockerControl(request);
    focusCard(request.service);
  };

  if (loading) return <PageLoading />;

  return (
    <Box>
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 2,
          mb: 3,
        }}
      >
        <Box>
          <Typography
            variant="h5"
            gutterBottom
            sx={{ display: 'flex', alignItems: 'center', gap: 1 }}
          >
            <HealthAndSafetyIcon /> Service Health Status
          </Typography>
          <Typography variant="body2" color="textSecondary">
            Readiness checks for all services in the observability stack
          </Typography>
        </Box>
        <ReloadButton
          variant="contained"
          busy={refreshingAll}
          onClick={() => void fetchAllServices()}
        >
          Refresh All
        </ReloadButton>
      </Box>

      <HealthOverview counts={statusCounts} lastUpdatedAt={lastUpdatedAt} />

      {message && (
        <Alert severity={message.type} sx={{ mb: 2 }} onClose={dismissMessage}>
          {message.text}
        </Alert>
      )}

      {groupServices(services).map((group) => (
        <Fragment key={group.title}>
          <Typography variant="h6" gutterBottom sx={{ mt: 3 }}>
            {group.title}
          </Typography>
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(3, 1fr)' },
              gap: 2,
              mb: 3,
            }}
          >
            {group.services.map((service) => (
              <ServiceCard
                key={service.name}
                service={service}
                refreshing={refreshing.has(service.name)}
                acting={acting.has(service.name)}
                actionsEnabled={actionsEnabled[service.name] ?? false}
                onRefresh={() => void refreshService(service.name)}
                onAction={requestAction}
              />
            ))}
          </Box>
        </Fragment>
      ))}

      <ConfirmActionDialog
        open={confirmOpen}
        request={confirming}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={(request) => {
          setConfirmOpen(false);
          void submitDockerControl(request);
        }}
        onClosed={() => {
          // The dialog returns focus to the button that opened it, unless that button is gone.
          if (confirming && !isFocusInCard(confirming.service)) focusCard(confirming.service);
        }}
      />
    </Box>
  );
}
