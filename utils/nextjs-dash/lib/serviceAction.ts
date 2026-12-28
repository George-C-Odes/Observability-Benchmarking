import type { DockerControlAction } from './dockerComposeControl';
import { isTerminalStatus, type JobStatus } from './jobRunner/model';
import type { ServiceHealth } from './serviceHealthModel';

const JOB_POLL_MS = 1_000;
const HEALTH_POLL_MS = 2_000;
/** Time for a service to become ready, or to go down, once the command has ended. */
const EFFECT_TIMEOUT_MS = 90_000;
/** Long enough for the orchestrator or the dashboard to restart itself. */
const LOST_CONTACT_MS = 60_000;

export type ServiceActionRequest = { service: string; action: DockerControlAction };

/** The dashboard runs its commands through these, so it can't start them again itself. */
const CONTROL_PLANE_SERVICES = ['nextjs-dash', 'orchestrator'];

export function cutsOffDashboard({ service, action }: ServiceActionRequest): boolean {
  return CONTROL_PLANE_SERVICES.includes(service) && (action === 'stop' || action === 'delete');
}

/** The orchestrator runs the command itself, so recreating its own container would stop it halfway. */
export function isActionSupported({ service, action }: ServiceActionRequest): boolean {
  return !(service === 'orchestrator' && action === 'recreate');
}

/** Whether the user should confirm the action, because one more click would not undo it. */
export function needsConfirmation(request: ServiceActionRequest): boolean {
  return request.action === 'delete' || cutsOffDashboard(request);
}

export type ServiceActionClient = {
  /** Resolves to null when the orchestrator does not know the job. */
  readJob: (jobId: string) => Promise<Pick<JobStatus, 'status' | 'lastLine'> | null>;
  readOne: (service: string) => Promise<ServiceHealth | null>;
};

export type ServiceActionOutcome =
  | { result: 'reached'; health: ServiceHealth }
  /** The command ended, but the service is not in the expected state. */
  | { result: 'not-reached'; health: ServiceHealth | null }
  | { result: 'failed'; reason?: string }
  | { result: 'lost-contact' };

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** Has no overall time limit, because starting a service can build its image first. */
async function waitForJob(client: ServiceActionClient, jobId: string, signal: AbortSignal) {
  let lastContact = Date.now();
  for (;;) {
    try {
      const job = await client.readJob(jobId);
      if (!job) return 'forgotten';
      if (isTerminalStatus(job.status)) return job;
      lastContact = Date.now();
    } catch {
      if (Date.now() - lastContact > LOST_CONTACT_MS) return 'lost-contact';
    }
    await sleep(JOB_POLL_MS, signal);
  }
}

/**
 * Follows a submitted service action until its command has ended and the service is up or
 * down as intended. Rejects only when `signal` aborts.
 */
export async function followServiceAction(
  client: ServiceActionClient,
  { service, action, jobId }: ServiceActionRequest & { jobId: string },
  signal: AbortSignal,
): Promise<ServiceActionOutcome> {
  const job = await waitForJob(client, jobId, signal);
  if (job === 'lost-contact') return { result: 'lost-contact' };
  // A forgotten job usually means that the orchestrator restarted. The service can still tell.
  if (job !== 'forgotten' && job.status !== 'SUCCEEDED') {
    return { result: 'failed', reason: job.lastLine };
  }

  const expected = action === 'stop' || action === 'delete' ? 'down' : 'up';
  const deadline = Date.now() + EFFECT_TIMEOUT_MS;
  let health: ServiceHealth | null = null;
  for (;;) {
    health = await client.readOne(service).catch(() => health);
    if (health?.status === expected) return { result: 'reached', health };
    if (Date.now() >= deadline) return { result: 'not-reached', health };
    await sleep(HEALTH_POLL_MS, signal);
  }
}
