import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import '@/__tests__/_helpers/mockScopedServerLogger';

vi.mock('@/lib/orchestratorClient', () => ({
  getJobStatusWithRunId: vi.fn(),
}));

import * as orch from '@/lib/orchestratorClient';
import { OrchestratorError } from '@/lib/orchestratorError';
import { classifyMetaFailure } from '@/lib/jobRunner/model';
import { GET } from '@/app/api/orchestrator/events/meta/route';

const read = (query: string) =>
  GET(new NextRequest(`http://localhost/api/orchestrator/events/meta${query}`));

describe('/api/orchestrator/events/meta route', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('returns 400 when jobId is missing', async () => {
    const res = await read('');
    expect(res.status).toBe(400);
    expect(res.headers.get('x-request-id')).toBeTruthy();
    await expect(res.json()).resolves.toEqual({ error: 'A valid jobId is required' });
    expect(orch.getJobStatusWithRunId).not.toHaveBeenCalled();
  });

  it('returns request metadata when the orchestrator knows the job', async () => {
    vi.mocked(orch.getJobStatusWithRunId).mockResolvedValue({ jobId: 'job-1', status: 'RUNNING' });

    const res = await read('?jobId=job-1&runId=run-1');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const requestId = res.headers.get('x-request-id');
    await expect(res.json()).resolves.toEqual({ requestId, jobId: 'job-1', runId: 'run-1' });
    expect(orch.getJobStatusWithRunId).toHaveBeenCalledWith('job-1', 'run-1');
  });

  it.each([
    [404, 'job_not_found'],
    [409, 'stale_run'],
  ])('passes on a definite %i, which ends the job in the UI', async (status, error) => {
    vi.mocked(orch.getJobStatusWithRunId).mockRejectedValue(new OrchestratorError('no', status));
    const res = await read('?jobId=job-1&runId=run-1');
    expect(res.status).toBe(status);
    await expect(res.json()).resolves.toMatchObject({ error });
    expect(classifyMetaFailure(status, '')).not.toBeNull();
  });

  it.each([
    new OrchestratorError('overloaded', 503),
    new OrchestratorError('misconfigured', 400),
    new TypeError('fetch failed'),
    new DOMException('timed out', 'TimeoutError'),
  ])('returns 502 without a definite answer, so the UI keeps reconnecting (%s)', async (error) => {
    vi.mocked(orch.getJobStatusWithRunId).mockRejectedValue(error);
    const res = await read('?jobId=job-1&runId=run-1');
    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toMatchObject({ error: 'orchestrator_unavailable' });
    expect(classifyMetaFailure(502, '')).toBeNull();
  });
});
