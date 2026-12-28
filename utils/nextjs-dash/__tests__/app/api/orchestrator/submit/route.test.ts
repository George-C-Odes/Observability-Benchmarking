import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import '@/__tests__/_helpers/mockScopedServerLogger';

vi.mock('@/lib/orchestratorClient', () => ({
  submitCommandWithRunId: vi.fn(),
}));

import * as orch from '@/lib/orchestratorClient';
import { POST } from '@/app/api/orchestrator/submit/route';

describe('/api/orchestrator/submit route', () => {
  it('rejects malformed JSON without submitting a command', async () => {
    const res = await POST(
      new NextRequest('http://localhost/api/orchestrator/submit', {
        method: 'POST',
        body: '{',
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    expect(res.status).toBe(400);
    expect(orch.submitCommandWithRunId).not.toHaveBeenCalled();
  });

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('returns 400 when command is missing', async () => {
    const req = new NextRequest('http://localhost/api/orchestrator/submit', {
      method: 'POST',
      body: JSON.stringify({ runId: 'run-1' }),
      headers: { 'Content-Type': 'application/json' },
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: 'command is required' });
  });

  it('forwards the run ID and returns the submitted job id', async () => {
    vi.mocked(orch.submitCommandWithRunId).mockResolvedValue({ jobId: 'job-123', runId: 'run-1' });

    const req = new NextRequest('http://localhost/api/orchestrator/submit', {
      method: 'POST',
      body: JSON.stringify({ command: 'docker compose up', runId: 'run-1' }),
      headers: { 'Content-Type': 'application/json' },
    });

    const res = await POST(req);
    expect(orch.submitCommandWithRunId).toHaveBeenCalledWith('docker compose up', 'run-1');
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ jobId: 'job-123', requestId: expect.any(String) });
  });

  it('returns 502 when orchestrator omits the job id', async () => {
    vi.mocked(orch.submitCommandWithRunId).mockResolvedValue({ jobId: '' });

    const req = new NextRequest('http://localhost/api/orchestrator/submit', {
      method: 'POST',
      body: JSON.stringify({ command: 'docker compose ps' }),
      headers: { 'Content-Type': 'application/json' },
    });

    const res = await POST(req);
    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toEqual({
      error: 'orchestrator_submit_failed',
      message: 'No jobId returned from orchestrator.',
    });
  });
});
