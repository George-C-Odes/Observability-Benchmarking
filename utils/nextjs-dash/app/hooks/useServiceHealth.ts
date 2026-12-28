'use client';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useServiceActionsConfig } from './useServiceActionsConfig';
import { useTimedPulse } from './useTimedPulse';
import {
  toPending,
  byName,
  countByStatus,
  type ServiceHealth,
  type ServiceMessage,
} from '@/lib/serviceHealthModel';
import { apiErrorReason, withReason } from '@/lib/apiError';
import type { DockerControlAction } from '@/lib/dockerComposeControl';
import { followServiceAction } from '@/lib/serviceAction';
import { serviceHealthClient, type ServiceHealthClient } from '@/lib/serviceHealthClient';
export function useServiceHealth(client: ServiceHealthClient = serviceHealthClient) {
  const [knownServices, setServices] = useState<ServiceHealth[]>([]);
  /** Until the first answer, there is nothing to show. */
  const [loading, setLoading] = useState(true);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [refreshing, setRefreshing] = useState<Set<string>>(new Set());
  const requestVersionRef = useRef(0);
  const allRequestVersionRef = useRef(0);
  const serviceRequestVersionsRef = useRef(new Map<string, number>());
  const pendingRefreshesRef = useRef(new Map<string, number>());
  /** Services with an action under way, from the click until the action has taken effect. */
  const [acting, setActing] = useState<ReadonlySet<string>>(new Set());
  const unmountRef = useRef<AbortController | null>(null);
  const [message, setMessage] = useState<ServiceMessage | null>(null);

  const serviceActionsCfg = useServiceActionsConfig();

  // Laid over the last known health, so that no read can end "pending" early.
  const services = useMemo(
    () => knownServices.map((s) => (acting.has(s.name) ? toPending(s) : s)),
    [knownServices, acting],
  );
  const statusCounts = useMemo(() => countByStatus(services), [services]);
  const countsPulseKey = useMemo(
    () => `${statusCounts.up}-${statusCounts.down}-${statusCounts.pending}-${statusCounts.total}`,
    [statusCounts.up, statusCounts.down, statusCounts.pending, statusCounts.total],
  );
  const { on: countsPulseOn } = useTimedPulse({
    durationMs: 700,
    trigger: countsPulseKey,
    allowFalsy: true,
  });

  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);
  const updatedFlashTrigger = lastUpdatedAt?.toISOString() ?? null;
  const { on: updatedFlashOn } = useTimedPulse({
    durationMs: 900,
    trigger: updatedFlashTrigger,
    allowFalsy: true,
  });

  const markUpdated = useCallback(() => setLastUpdatedAt(new Date()), []);

  const applyAllServices = useCallback(
    (nextServices: ServiceHealth[], version: number) => {
      if (allRequestVersionRef.current !== version) return;
      setServices((previous) => {
        // Preserve services with a newer individual request, even if omitted by this list.
        const hasNewerRead = (name: string) =>
          (serviceRequestVersionsRef.current.get(name) ?? 0) > version;
        return [
          ...nextServices.filter((service) => !hasNewerRead(service.name)),
          ...previous.filter((service) => hasNewerRead(service.name)),
        ].sort(byName);
      });
      markUpdated();
    },
    [markUpdated],
  );

  const fetchAllServices = useCallback(async () => {
    const version = ++requestVersionRef.current;
    allRequestVersionRef.current = version;
    setRefreshingAll(true);
    setMessage(null);
    try {
      applyAllServices(await client.readAll(), version);
    } catch {
      if (allRequestVersionRef.current !== version) return;
      setMessage({
        type: 'error',
        text: 'Failed to check service health (dashboard backend unreachable)',
      });
    } finally {
      if (allRequestVersionRef.current === version) {
        setLoading(false);
        setRefreshingAll(false);
      }
    }
  }, [applyAllServices, client]);

  const refreshService = useCallback(
    async (serviceName: string) => {
      const version = ++requestVersionRef.current;
      serviceRequestVersionsRef.current.set(serviceName, version);
      pendingRefreshesRef.current.set(
        serviceName,
        (pendingRefreshesRef.current.get(serviceName) ?? 0) + 1,
      );
      setRefreshing((previous) => new Set(previous).add(serviceName));
      try {
        const single = await client.readOne(serviceName);

        if (
          single &&
          allRequestVersionRef.current < version &&
          serviceRequestVersionsRef.current.get(serviceName) === version
        ) {
          setServices((prev) =>
            prev.map((s) => (s.name === serviceName ? single : s)).sort(byName),
          );
          markUpdated();
        }
      } catch {
        // ignore
      } finally {
        const remaining = (pendingRefreshesRef.current.get(serviceName) ?? 1) - 1;
        if (remaining > 0) {
          pendingRefreshesRef.current.set(serviceName, remaining);
        } else {
          pendingRefreshesRef.current.delete(serviceName);
          setRefreshing((previous) => {
            const next = new Set(previous);
            next.delete(serviceName);
            return next;
          });
        }
      }
    },
    [markUpdated, client],
  );

  useEffect(() => {
    const controller = new AbortController();
    unmountRef.current = controller;
    return () => controller.abort();
  }, []);

  const showHealth = useCallback(
    (health: ServiceHealth) => {
      // Reads that started earlier are out of date now.
      serviceRequestVersionsRef.current.set(health.name, ++requestVersionRef.current);
      setServices((prev) => prev.map((s) => (s.name === health.name ? health : s)).sort(byName));
      markUpdated();
    },
    [markUpdated],
  );

  const submitDockerControl = useCallback(
    async (service: string, action: DockerControlAction) => {
      const signal = unmountRef.current?.signal;
      if (!signal) return;
      const fail = (text: string, reason?: string) =>
        setMessage({ type: 'error', text: withReason(text, reason), service });

      setActing((prev) => new Set(prev).add(service));
      markUpdated();

      try {
        const jobId = await client.submitAction({ service, action });
        if (signal.aborted) return;
        setMessage({
          type: 'success',
          text: `Submitted ${action} for ${service}. Its status updates when the action is done.`,
          service,
        });

        const outcome = await followServiceAction(client, { service, action, jobId }, signal);
        if (outcome.result === 'reached') {
          showHealth(outcome.health);
          const { status } = outcome.health;
          setMessage({
            type: 'success',
            text: `Finished ${action} for ${service}. It is ${status}.`,
            service,
          });
        } else if (outcome.result === 'not-reached') {
          if (outcome.health) showHealth(outcome.health);
          const state = outcome.health ? `is still ${outcome.health.status}` : 'does not answer';
          fail(`Finished ${action} for ${service}, but it ${state}`, outcome.health?.error);
        } else if (outcome.result === 'failed') {
          fail(`Failed to ${action} ${service}`, outcome.reason);
          void refreshService(service);
        } else {
          fail(`Lost contact with the orchestrator during ${action} for ${service}`);
        }
      } catch (error) {
        if (signal.aborted) return;
        // An HttpError carries the response body.
        const reason = apiErrorReason((error as { bodyText?: unknown } | null)?.bodyText);
        fail(`Failed to submit ${action} for ${service}`, reason);
        void refreshService(service);
      } finally {
        setActing((prev) => {
          const next = new Set(prev);
          next.delete(service);
          return next;
        });
      }
    },
    [markUpdated, refreshService, showHealth, client],
  );

  useEffect(() => {
    let cancelled = false;
    const version = ++requestVersionRef.current;
    allRequestVersionRef.current = version;

    const loadInitialServices = async () => {
      try {
        const nextServices = await client.readAll();
        if (cancelled) return;

        applyAllServices(nextServices, version);
      } catch {
        if (cancelled || allRequestVersionRef.current !== version) return;
        setMessage({
          type: 'error',
          text: 'Failed to check service health (dashboard backend unreachable)',
        });
      } finally {
        if (!cancelled && allRequestVersionRef.current === version) {
          setLoading(false);
        }
      }
    };

    void loadInitialServices();

    return () => {
      cancelled = true;
    };
  }, [applyAllServices, client]);

  const groupedServices = useMemo(() => {
    const observability = services
      .filter((s) => ['alloy', 'grafana', 'loki', 'mimir', 'pyroscope', 'tempo'].includes(s.name))
      .sort(byName);
    const spring = services.filter((s) => s.name.startsWith('spring-')).sort(byName);
    const quarkus = services.filter((s) => s.name.startsWith('quarkus-')).sort(byName);
    const micronaut = services.filter((s) => s.name.startsWith('micronaut-')).sort(byName);
    const helidon = services.filter((s) => s.name.startsWith('helidon-')).sort(byName);
    const spark = services.filter((s) => s.name.startsWith('spark-')).sort(byName);
    const javalin = services.filter((s) => s.name.startsWith('javalin-')).sort(byName);
    const dropwizard = services.filter((s) => s.name.startsWith('dropwizard-')).sort(byName);
    const vertx = services.filter((s) => s.name.startsWith('vertx-')).sort(byName);
    const pekko = services.filter((s) => s.name.startsWith('pekko-')).sort(byName);
    const go = services.filter((s) => s.name.startsWith('go')).sort(byName);
    const django = services.filter((s) => s.name.startsWith('django-')).sort(byName);
    const utils = services
      .filter((s) => ['nextjs-dash', 'orchestrator', 'wrk2'].includes(s.name))
      .sort(byName);

    return {
      observability,
      spring,
      quarkus,
      micronaut,
      helidon,
      spark,
      javalin,
      dropwizard,
      vertx,
      pekko,
      go,
      django,
      utils,
    };
  }, [services]);

  const dismissMessage = useCallback(() => setMessage(null), []);

  return {
    dismissMessage,
    lastUpdatedAt,
    countsPulseKey,
    loading,
    refreshingAll,
    refreshing,
    acting,
    message,
    serviceActionsCfg,
    statusCounts,
    countsPulseOn,
    updatedFlashOn,
    fetchAllServices,
    refreshService,
    submitDockerControl,
    groupedServices,
  };
}
