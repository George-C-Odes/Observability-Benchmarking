import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/__tests__/_helpers/mockOrchestratorConfig';
import '@/__tests__/_helpers/mockScopedServerLogger';
import { GET as getEvents } from '@/app/api/orchestrator/events/route';
import { GET as getMeta } from '@/app/api/orchestrator/events/meta/route';
import { GET as getStatus } from '@/app/api/orchestrator/status/route';
import { POST as submit } from '@/app/api/orchestrator/submit/route';

const JOB = '3f2b8c1e-0000-4000-8000-000000000001';
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

/** Follows the orchestrator's contract: one job at a time, run IDs checked per job. */
function fakeOrchestrator() {
  const jobs = new Map<string, string>();
  return {
    restart: () => jobs.clear(),
    async fetch(input: RequestInfo | URL, init?: RequestInit) {
      const url = new URL(String(input));
      if (url.pathname === '/v1/run') {
        if (jobs.size > 0) return json(503, { error: 'orchestrator_busy' });
        const { runId } = JSON.parse(String(init?.body)) as { runId: string };
        jobs.set(JOB, runId);
        return json(200, { jobId: JOB, runId });
      }
      const boundRun = jobs.get(url.pathname.split('/')[3]);
      if (!boundRun) return json(404, { error: 'not_found' });
      if (url.searchParams.get('runId') !== boundRun) return json(409, { error: 'stale_run' });
      return json(200, { jobId: JOB, status: 'RUNNING' });
    },
  };
}

const submitRun = (runId: string) =>
  submit(
    new NextRequest('http://localhost/api/orchestrator/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'docker compose ps', runId }),
    }),
  );

describe('job routes across runs', () => {
  let orchestrator: ReturnType<typeof fakeOrchestrator>;

  beforeEach(() => {
    orchestrator = fakeOrchestrator();
    vi.spyOn(globalThis, 'fetch').mockImplementation(orchestrator.fetch);
  });
  afterEach(() => vi.restoreAllMocks());

  describe.each([
    ['events/meta', getMeta],
    ['events', getEvents],
    ['status', getStatus],
  ])('%s', (path, handler) => {
    const read = async (runId: string, jobId = JOB) => {
      const query = new URLSearchParams({ jobId, runId });
      const url = `http://localhost/api/orchestrator/${path}?${query}`;
      return (await handler(new NextRequest(url))).status;
    };

    it('keeps serving a running job after another tab is refused', async () => {
      expect((await submitRun('run-a')).status).toBe(200);
      expect((await submitRun('run-b')).status).toBe(503);
      expect(await read('run-a')).toBe(200);
    });

    it('serves a job that this dashboard process did not submit', async () => {
      await orchestrator.fetch('http://orchestrator:3002/v1/run', {
        body: JSON.stringify({ runId: 'run-a' }),
      });
      expect(await read('run-a')).toBe(200);
    });

    it('reports another run as stale and a forgotten job as missing', async () => {
      await submitRun('run-a');
      expect(await read('run-b')).toBe(409);
      orchestrator.restart();
      expect(await read('run-a')).toBe(404);
    });

    it.each(['../env#', '../../q/health', '..', 'a/b', 'a?b', 'a%2fb'])(
      'refuses job ID %s without calling the orchestrator',
      async (jobId) => {
        expect(await read('run-a', jobId)).toBe(400);
        expect(fetch).not.toHaveBeenCalled();
      },
    );
  });
});
