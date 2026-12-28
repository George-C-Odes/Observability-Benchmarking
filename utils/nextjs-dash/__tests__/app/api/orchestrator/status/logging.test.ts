import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/orchestratorClient', () => ({ getJobStatusWithRunId: vi.fn() }));

import { GET } from '@/app/api/orchestrator/status/route';
import { getServerLogBuffer } from '@/lib/logBuffer';
import { getJobStatusWithRunId } from '@/lib/orchestratorClient';
import { OrchestratorUnavailableError } from '@/lib/orchestratorError';

const poll = () => GET(new NextRequest('http://localhost/api/orchestrator/status?jobId=job-1'));
const loggedLevels = () =>
  getServerLogBuffer()
    .snapshot()
    .map((entry) => entry.level);

beforeEach(() => {
  vi.stubEnv('NEXTJS_DASH_SERVER_LOG_LEVEL', 'info');
  for (const method of ['log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  getServerLogBuffer().clear();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// Service Health polls every second for as long as a command runs.
it('logs nothing for a successful poll, but still logs failures', async () => {
  vi.mocked(getJobStatusWithRunId).mockResolvedValueOnce({ jobId: 'job-1', status: 'RUNNING' });
  expect((await poll()).status).toBe(200);
  expect(loggedLevels()).toEqual([]);

  vi.mocked(getJobStatusWithRunId).mockRejectedValueOnce(
    new OrchestratorUnavailableError('GET /v1/jobs/job-1', new Error('offline')),
  );
  expect((await poll()).status).toBe(502);
  expect(loggedLevels()).toEqual(['error']);
});
