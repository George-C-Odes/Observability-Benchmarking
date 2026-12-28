import { describe, expect, it, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/orchestratorClient', () => {
  return {
    getBenchmarkTargets: vi.fn(),
    updateBenchmarkTargets: vi.fn(),
  };
});

import * as orch from '@/lib/orchestratorClient';
import { GET, POST } from '@/app/api/benchmark-targets/route';

describe('/api/benchmark-targets route', () => {
  it.each([{ urls: [42] }, { urls: [''] }])(
    'rejects invalid target entries ($urls) before updating upstream',
    async ({ urls }) => {
      const res = await POST(
        new NextRequest('http://localhost/api/benchmark-targets', {
          method: 'POST',
          body: JSON.stringify({ urls }),
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'urls must be an array of non-empty strings' });
      expect(orch.updateBenchmarkTargets).not.toHaveBeenCalled();
    },
  );
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('GET returns benchmark target URLs', async () => {
    const mockUrls = [
      'http://quarkus-jvm:8080/hello/platform',
      'http://spring-jvm-tomcat-platform:8080/hello/platform',
    ];
    vi.mocked(orch.getBenchmarkTargets).mockResolvedValue({ urls: mockUrls });

    const req = new NextRequest('http://localhost/api/benchmark-targets', { method: 'GET' });
    const res = await GET(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.urls).toEqual(mockUrls);
  });

  it('POST returns 400 when urls is not an array', async () => {
    const req = new NextRequest('http://localhost/api/benchmark-targets', {
      method: 'POST',
      body: JSON.stringify({ urls: 'not-an-array' }),
      headers: { 'Content-Type': 'application/json' },
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it('POST returns 400 when urls is missing', async () => {
    const req = new NextRequest('http://localhost/api/benchmark-targets', {
      method: 'POST',
      body: JSON.stringify({}),
      headers: { 'Content-Type': 'application/json' },
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it('POST updates benchmark targets', async () => {
    vi.mocked(orch.updateBenchmarkTargets).mockResolvedValue({ version: 'v2' });

    const urls = ['http://quarkus-jvm:8080/hello/platform'];
    const req = new NextRequest('http://localhost/api/benchmark-targets', {
      method: 'POST',
      body: JSON.stringify({ urls }),
      headers: { 'Content-Type': 'application/json' },
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(orch.updateBenchmarkTargets).toHaveBeenCalledWith(urls, undefined);
  });

  it('POST passes the version on, and returns the new one', async () => {
    vi.mocked(orch.updateBenchmarkTargets).mockResolvedValue({ version: 'v2' });
    const res = await POST(
      new NextRequest('http://localhost/api/benchmark-targets', {
        method: 'POST',
        body: JSON.stringify({ urls: ['http://go:8080/x'], version: 'v1' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    expect(orch.updateBenchmarkTargets).toHaveBeenCalledWith(['http://go:8080/x'], 'v1');
    expect(await res.json()).toEqual({ success: true, version: 'v2' });
  });

  it('POST refuses an unusable version instead of saving without the check', async () => {
    const res = await POST(
      new NextRequest('http://localhost/api/benchmark-targets', {
        method: 'POST',
        body: JSON.stringify({ urls: ['http://go:8080/x'], version: 1 }),
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    expect(res.status).toBe(400);
    expect(orch.updateBenchmarkTargets).not.toHaveBeenCalled();
  });
});
