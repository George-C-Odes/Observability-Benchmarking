import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@/__tests__/_helpers/mockOrchestratorConfig';
import '@/__tests__/_helpers/mockScopedServerLogger';
import { GET as readTargets, POST as saveTargets } from '@/app/api/benchmark-targets/route';
import { POST as controlService } from '@/app/api/docker/control/route';
import { GET as readEnv, POST as saveEnv } from '@/app/api/env/route';
import { GET as readHealth } from '@/app/api/health/route';
import { GET as streamEvents } from '@/app/api/orchestrator/events/route';
import { GET as readStatus } from '@/app/api/orchestrator/status/route';
import { POST as submit } from '@/app/api/orchestrator/submit/route';
import { GET as readScripts } from '@/app/api/scripts/route';

type Route = (req: NextRequest) => Promise<Response>;

const get = (route: unknown, query = '') => ({ route: route as Route, query, init: {} });
const post = (route: unknown, body: unknown) => ({
  route: route as Route,
  query: '',
  init: { method: 'POST', body: JSON.stringify(body) },
});

/** Every route that relays an orchestrator answer to the browser. */
const ROUTES = {
  submit: post(submit, { command: 'docker compose ps' }),
  'docker/control': post(controlService, { service: 'grafana', action: 'stop' }),
  'env save': post(saveEnv, { content: 'A: 1' }),
  'targets save': post(saveTargets, { urls: ['http://go:8080/hello/virtual'] }),
  'env read': get(readEnv),
  'targets read': get(readTargets),
  scripts: get(readScripts),
  health: get(readHealth),
  status: get(readStatus, '?jobId=job-1'),
  events: get(streamEvents, '?jobId=job-1'),
};

async function call(name: keyof typeof ROUTES) {
  const { route, query, init } = ROUTES[name];
  const res = await route(
    new NextRequest(`http://localhost/api/test${query}`, {
      headers: { 'Content-Type': 'application/json', 'x-request-id': 'rid-1' },
      ...init,
    }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const upstream = (status: number, body: unknown) =>
  vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(
      async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }),
    );

describe.each(Object.keys(ROUTES) as (keyof typeof ROUTES)[])(
  '%s: orchestrator failures',
  (name) => {
    afterEach(() => vi.restoreAllMocks());

    it('passes on a rejection with its reason', async () => {
      upstream(400, { error: 'bad_request', message: 'Command is not allowed' });
      expect(await call(name)).toMatchObject({
        status: 400,
        body: { error: 'orchestrator_rejected', message: 'Command is not allowed' },
      });
    });

    it('reports a busy orchestrator as 503', async () => {
      upstream(503, { error: 'orchestrator_busy', message: 'Another job is running' });
      expect(await call(name)).toMatchObject({ status: 503, body: { error: 'orchestrator_busy' } });
    });

    it('does not call any other 503 busy', async () => {
      upstream(503, 'Service Unavailable');
      expect(await call(name)).toMatchObject({
        status: 502,
        body: { error: 'orchestrator_failed' },
      });
    });

    it.each([401, 403])('blames the API key, not the user, for a %i', async (status) => {
      upstream(status, 'Invalid token');
      expect(await call(name)).toMatchObject({
        status: 502,
        body: {
          error: 'orchestrator_auth_failed',
          message: expect.stringContaining('ORCH_API_KEY'),
        },
      });
    });

    it('reports an orchestrator fault as 502 with its reason', async () => {
      upstream(500, { error: 'io_error', message: 'Cannot write the file' });
      expect(await call(name)).toMatchObject({
        status: 502,
        body: { error: 'orchestrator_failed', message: 'Cannot write the file' },
      });
    });

    it('reports an unreachable orchestrator as 502', async () => {
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed'));
      expect(await call(name)).toMatchObject({
        status: 502,
        body: { error: 'orchestrator_unreachable' },
      });
    });

    it('forwards the request ID', async () => {
      const fetchSpy = upstream(400, {});
      await call(name);
      expect(fetchSpy.mock.calls[0][1]?.headers).toMatchObject({ 'X-Request-Id': 'rid-1' });
    });

    // An open event stream has no time limit.
    it.skipIf(name === 'events')('gives up with 504 when no answer comes', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockRejectedValue(new DOMException('timed out', 'TimeoutError'));
      expect(await call(name)).toMatchObject({
        status: 504,
        body: { error: 'orchestrator_timeout' },
      });
      expect(fetchSpy.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
    });
  },
);
