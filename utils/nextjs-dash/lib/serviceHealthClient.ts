import type { DockerControlAction } from './dockerComposeControl';
import { fetchJson } from './fetchJson';
import { normalizeJobId, type JobStatus } from './jobRunner/model';
import { byName, normalizeServiceFromApi, type HealthApiService } from './serviceHealthModel';

function validateService(service: string) {
  if (!/^[a-z][a-z0-9-]*$/.test(service)) throw new Error('Invalid service name');
}

// Names from UI/API responses are untrusted. Only fixed same-origin operations
// are available; service names are validated and encoded as query values.
// Response baseUrl is display data and is never a request destination.
export function createServiceHealthClient(readJson: typeof fetchJson) {
  return {
    async readAll() {
      const data = await readJson<{ services?: HealthApiService[] }>('/api/health', {
        redirect: 'error',
      });
      return (data.services || []).map(normalizeServiceFromApi).sort(byName);
    },
    async readOne(service: string) {
      validateService(service);
      const data = await readJson<{ services?: HealthApiService[] }>(
        `/api/health?service=${encodeURIComponent(service)}`,
        { redirect: 'error' },
      );
      const raw = Array.isArray(data?.services) && data.services.length ? data.services[0] : null;
      return raw ? normalizeServiceFromApi(raw) : null;
    },
    /** @returns the ID of the job that carries out the action */
    async submitAction(payload: { service: string; action: DockerControlAction }) {
      validateService(payload.service);
      if (!['start', 'stop', 'restart', 'recreate', 'delete'].includes(payload.action))
        throw new Error('Invalid service action');
      const data = await readJson<{ jobId?: unknown }>('/api/docker/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        redirect: 'error',
      });
      const jobId = normalizeJobId(data?.jobId);
      if (!jobId) throw new Error('No job ID returned');
      return jobId;
    },
    /** Resolves to null when the orchestrator does not know the job. */
    async readJob(jobId: string) {
      try {
        return await readJson<Pick<JobStatus, 'status' | 'lastLine'>>(
          `/api/orchestrator/status?jobId=${encodeURIComponent(jobId)}`,
          { redirect: 'error' },
        );
      } catch (error) {
        if ((error as { status?: unknown } | null)?.status === 404) return null;
        throw error;
      }
    },
  };
}
export type ServiceHealthClient = ReturnType<typeof createServiceHealthClient>;
export const serviceHealthClient = createServiceHealthClient(fetchJson);
