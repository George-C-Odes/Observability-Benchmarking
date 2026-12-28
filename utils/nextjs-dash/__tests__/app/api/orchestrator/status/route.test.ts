import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import '@/__tests__/_helpers/mockScopedServerLogger';

vi.mock('@/lib/orchestratorClient', () => ({
  getJobStatusWithRunId: vi.fn(),
}));

import * as orch from '@/lib/orchestratorClient';
import { OrchestratorError } from '@/lib/orchestratorError';
import { GET } from '@/app/api/orchestrator/status/route';

describe('/api/orchestrator/status route', () => {
  it.each([new Error('offline'), 'offline', null])(
    'returns 500 for unexpected upstream failure %s',
    async (failure) => {
      vi.mocked(orch.getJobStatusWithRunId).mockRejectedValue(failure);
      const res = await GET(
        new NextRequest('http://localhost/api/orchestrator/status?jobId=job-1'),
      );
      expect(res.status).toBe(500);
      expect(await res.json()).toHaveProperty('error');
    },
  );

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('returns 400 when jobId is missing', async () => {
    const res = await GET(new NextRequest('http://localhost/api/orchestrator/status'));
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: 'A valid jobId is required' });
  });

  it('returns the job status and forwards the run ID', async () => {
    vi.mocked(orch.getJobStatusWithRunId).mockResolvedValue({
      jobId: 'job-1',
      status: 'RUNNING',
    });

    const req = new NextRequest(
      'http://localhost/api/orchestrator/status?jobId=job-1&runId=run-active',
    );
    const res = await GET(req);

    expect(orch.getJobStatusWithRunId).toHaveBeenCalledWith('job-1', 'run-active');
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ jobId: 'job-1', status: 'RUNNING' });
  });

  it.each([
    [404, 'job_not_found'],
    [409, 'stale_run'],
  ])('passes on the orchestrator rejection %i', async (status, error) => {
    vi.mocked(orch.getJobStatusWithRunId).mockRejectedValue(new OrchestratorError('no', status));

    const res = await GET(new NextRequest('http://localhost/api/orchestrator/status?jobId=job-1'));
    expect(res.status).toBe(status);
    await expect(res.json()).resolves.toMatchObject({ error });
  });
});
