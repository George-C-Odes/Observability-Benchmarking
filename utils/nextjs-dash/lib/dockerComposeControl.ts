import { findServiceGroup } from '@/lib/serviceCatalog';

export const DOCKER_CONTROL_ACTIONS = ['start', 'stop', 'restart', 'recreate', 'delete'] as const;

export type DockerControlAction = (typeof DOCKER_CONTROL_ACTIONS)[number];

export function isDockerControlAction(value: unknown): value is DockerControlAction {
  return (DOCKER_CONTROL_ACTIONS as readonly unknown[]).includes(value);
}

interface DockerControlCommandParams {
  service: string;
  action: DockerControlAction;
}

/** The benchmark services are behind Compose profiles, and need those of the stack they report to. */
function composePrefixForService(serviceName: string): string {
  const base = 'docker compose';
  return findServiceGroup(serviceName)?.kind === 'benchmark'
    ? `${base} --profile=OBS --profile=SERVICES`
    : base;
}

/**
 * Build the docker compose command string for a control action.
 *
 * Contract:
 * - Pure function (no env access)
 * - Mirrors the semantics expected by /api/docker/control
 */
export function buildDockerControlCommand(params: DockerControlCommandParams): string {
  const { service, action } = params;
  const compose = composePrefixForService(service);

  if (action === 'start') {
    return `${compose} up -d ${service}`;
  }

  if (action === 'restart') {
    return `${compose} restart ${service}`;
  }

  if (action === 'recreate') {
    return `${compose} up -d --force-recreate ${service}`;
  }

  if (action === 'delete') {
    // `-s` == stop container if running
    return `${compose} rm -f -s ${service}`;
  }

  // stop
  return `${compose} stop ${service}`;
}
