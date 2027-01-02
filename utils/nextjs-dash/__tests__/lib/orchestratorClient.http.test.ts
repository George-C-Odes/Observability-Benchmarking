import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/config', () => ({
  orchestratorConfig: {
    url: 'http://orchestrator:3002',
    apiKey: 'secret-token',
  },
}));

import {
  getBenchmarkTargets,
  getCommandPresets,
  getEnvFile,
  getJobStatusWithRunId,
  getServiceHealth,
  submitCommand,
  updateBenchmarkTargets,
  updateEnvFile,
} from '@/lib/orchestratorClient';
import { withRequestContext } from '@/lib/requestContext';

describe('orchestratorClient HTTP helpers', () => {
  it('reports GET failures with the upstream status and body', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('unavailable', { status: 503 }));
    await expect(getEnvFile()).rejects.toThrow(
      'Orchestrator GET /v1/env failed (503): unavailable',
    );
  });

  it('sends the API key with the read of the environment file, and with no other read', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json({ content: '' }));
    await getEnvFile();
    await getBenchmarkTargets();
    const keys = fetchSpy.mock.calls.map(([, init]) =>
      new Headers(init?.headers).get('Authorization'),
    );
    expect(keys).toEqual([expect.stringMatching(/^Bearer .+/), null]);
  });

  it('omits optional run IDs and request IDs when absent', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(
        async () => new Response(JSON.stringify({ jobId: 'job-1', status: 'RUNNING' })),
      );
    await submitCommand('docker compose ps', null);
    expect(fetchSpy).toHaveBeenNthCalledWith(
      1,
      'http://orchestrator:3002/v1/run',
      expect.objectContaining({ body: JSON.stringify({ command: 'docker compose ps' }) }),
    );
    await getJobStatusWithRunId('job-1', null);
    expect(fetchSpy).toHaveBeenNthCalledWith(2, 'http://orchestrator:3002/v1/jobs/job-1', {
      method: 'GET',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      signal: expect.any(AbortSignal),
    });
  });

  it('exposes the upstream status so that callers need not parse the message', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () => new Response('stale', { status: 409 }),
    );
    await expect(getJobStatusWithRunId('job-1', 'run-1')).rejects.toMatchObject({ status: 409 });
    await expect(submitCommand('docker compose ps')).rejects.toMatchObject({ status: 409 });
  });
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('performs GET requests with request-id propagation', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await expect(withRequestContext(() => getServiceHealth('a&b'), 'rid-123')).resolves.toEqual({
      ok: true,
    });
    expect(fetchSpy).toHaveBeenCalledWith('http://orchestrator:3002/v1/health?service=a%26b', {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Request-Id': 'rid-123',
      },
      signal: expect.any(AbortSignal),
    });
  });

  it('performs authenticated POST requests and throws on upstream errors', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ jobId: 'job-1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(new Response('busy', { status: 503 }));

    await expect(withRequestContext(() => submitCommand('echo hi'), 'rid-456')).resolves.toEqual({
      jobId: 'job-1',
    });
    expect(fetchSpy).toHaveBeenNthCalledWith(1, 'http://orchestrator:3002/v1/run', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: 'Bearer secret-token',
        'X-Request-Id': 'rid-456',
      },
      body: JSON.stringify({ command: 'echo hi' }),
      signal: expect.any(AbortSignal),
    });

    await expect(submitCommand('echo hi')).rejects.toThrow(
      'Orchestrator POST /v1/run failed (503): busy',
    );
  });

  it('uses helper wrappers for submit and job-status requests', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ jobId: 'job-submit' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ jobId: 'job-run', runId: 'run-1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ jobId: 'job-1', status: 'RUNNING' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

    await expect(submitCommand('docker compose ps')).resolves.toEqual({ jobId: 'job-submit' });
    await expect(submitCommand('docker compose up', 'run-1')).resolves.toEqual({
      jobId: 'job-run',
      runId: 'run-1',
    });
    await expect(
      withRequestContext(() => getJobStatusWithRunId('job-1', 'run/value'), 'rid-status'),
    ).resolves.toEqual({
      jobId: 'job-1',
      status: 'RUNNING',
    });

    expect(fetchSpy).toHaveBeenNthCalledWith(
      2,
      'http://orchestrator:3002/v1/run',
      expect.objectContaining({
        body: JSON.stringify({ command: 'docker compose up', runId: 'run-1' }),
      }),
    );
    expect(fetchSpy).toHaveBeenNthCalledWith(
      3,
      'http://orchestrator:3002/v1/jobs/job-1?runId=run%2Fvalue',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({ 'X-Request-Id': 'rid-status' }),
      }),
    );
  });

  it('uses helper wrappers for env and benchmark-target endpoints', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([{ title: 'OBS', command: 'docker compose up', category: 'multi-cont' }]),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ content: 'TIMEZONE: UTC' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ version: 'v2' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ urls: ['http://go:8080/hello/virtual'] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ version: 'v2' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

    await expect(getCommandPresets()).resolves.toHaveLength(1);
    await expect(getEnvFile()).resolves.toEqual({ content: 'TIMEZONE: UTC' });
    await expect(updateEnvFile('EXPORT_DIR: /changed', 'v1')).resolves.toEqual({ version: 'v2' });
    await expect(getBenchmarkTargets()).resolves.toEqual({
      urls: ['http://go:8080/hello/virtual'],
    });
    await expect(updateBenchmarkTargets(['http://go:8080/hello/virtual'], 'v1')).resolves.toEqual({
      version: 'v2',
    });
  });
});
