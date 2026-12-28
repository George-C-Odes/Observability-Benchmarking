import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/orchestratorClient', () => {
  return {
    submitCommand: vi.fn(async () => ({ jobId: 'job-1' })),
  };
});

import { submitCommand } from '@/lib/orchestratorClient';
import { POST } from '@/app/api/docker/control/route';

function makeRequest(body: unknown): Request {
  return new Request('http://localhost/api/docker/control', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('/api/docker/control', () => {
  it.each([undefined, 42, '   '])(
    'rejects invalid service %s without submitting',
    async (service) => {
      const res = await POST(makeRequest({ service, action: 'start' }) as never);
      expect(res.status).toBe(400);
      expect(submitCommand).not.toHaveBeenCalled();
    },
  );

  it('rejects unknown actions without submitting', async () => {
    const res = await POST(makeRequest({ service: 'grafana', action: 'destroy' }) as never);
    expect(res.status).toBe(400);
    expect(submitCommand).not.toHaveBeenCalled();
  });

  it('returns 500 for malformed JSON without submitting', async () => {
    const res = await POST(
      new Request('http://localhost/api/docker/control', {
        method: 'POST',
        body: '{',
        headers: { 'Content-Type': 'application/json' },
      }) as never,
    );
    expect(res.status).toBe(500);
    expect(submitCommand).not.toHaveBeenCalled();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('SERVICE_ACTIONS_ENABLE_ALL', 'true');
  });

  afterEach(() => vi.unstubAllEnvs());

  it.each(['grafana loki', 'grafana ', '--all', 'grafana;ls', 'unknown', 'toString'])(
    'rejects the unknown service "%s" without submitting',
    async (service) => {
      const res = await POST(makeRequest({ service, action: 'delete' }) as never);
      expect(res.status).toBe(400);
      expect(submitCommand).not.toHaveBeenCalled();
    },
  );

  it('does not recreate the orchestrator, which runs the command itself', async () => {
    const res = await POST(makeRequest({ service: 'orchestrator', action: 'recreate' }) as never);
    expect(res.status).toBe(400);
    expect(submitCommand).not.toHaveBeenCalled();
  });

  it('applies the flags that disable actions', async () => {
    vi.stubEnv('SERVICE_ACTIONS_ENABLE_ALL', 'false');
    vi.stubEnv('LOKI_ACTIONS_ENABLE', 'false');
    for (const service of ['go', 'loki']) {
      const res = await POST(makeRequest({ service, action: 'stop' }) as never);
      expect(res.status).toBe(403);
    }
    expect(submitCommand).not.toHaveBeenCalled();
  });

  it.each([
    ['Quarkus', 'quarkus-jvm'],
    ['Go', 'go'],
  ])('prepends compose profile flags for %s services (delete)', async (_kind, service) => {
    const expectedCommand = `docker compose --profile=OBS --profile=SERVICES rm -f -s ${service}`;
    const res = await POST(makeRequest({ service, action: 'delete' }) as unknown as never);

    expect(submitCommand).toHaveBeenCalledWith(expectedCommand);
    const json = (await res.json()) as { command?: string };
    expect(json.command).toBe(expectedCommand);
  });

  it('builds start command', async () => {
    const res = await POST(
      makeRequest({ service: 'grafana', action: 'start' }) as unknown as never,
    );

    expect(submitCommand).toHaveBeenCalledWith('docker compose up -d grafana');
    const json = (await res.json()) as { command?: string };
    expect(json.command).toBe('docker compose up -d grafana');
  });

  it('builds restart command', async () => {
    const res = await POST(
      makeRequest({ service: 'tempo', action: 'restart' }) as unknown as never,
    );

    expect(submitCommand).toHaveBeenCalledWith('docker compose restart tempo');
    const json = (await res.json()) as { command?: string };
    expect(json.command).toBe('docker compose restart tempo');
  });

  it('builds recreate command (explicit action)', async () => {
    const res = await POST(
      makeRequest({ service: 'tempo', action: 'recreate' }) as unknown as never,
    );

    expect(submitCommand).toHaveBeenCalledWith('docker compose up -d --force-recreate tempo');
    const json = (await res.json()) as { command?: string };
    expect(json.command).toBe('docker compose up -d --force-recreate tempo');
  });

  it('builds delete command (explicit action)', async () => {
    const res = await POST(
      makeRequest({ service: 'orchestrator', action: 'delete' }) as unknown as never,
    );

    expect(submitCommand).toHaveBeenCalledWith('docker compose rm -f -s orchestrator');

    const json = (await res.json()) as { command: string };
    expect(json.command).toBe('docker compose rm -f -s orchestrator');
  });
});
