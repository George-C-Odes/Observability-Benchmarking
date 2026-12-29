import { describe, expect, it, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/orchestratorClient', () => {
  return {
    getEnvFile: vi.fn(),
    updateEnvFile: vi.fn(),
  };
});

import * as orch from '@/lib/orchestratorClient';
import { GET, POST } from '@/app/api/env/route';

describe('/api/env route', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('GET passes on what the orchestrator read', async () => {
    const file = { content: 'HOST_REPO: /repo', version: 'v1', hostRepoSet: true };
    vi.mocked(orch.getEnvFile).mockResolvedValue(file);
    const res = await GET(new NextRequest('http://localhost/api/env'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(file);
  });

  it('POST returns 400 when content is not a string', async () => {
    const req = new NextRequest('http://localhost/api/env', {
      method: 'POST',
      body: JSON.stringify({ content: 123 }),
      headers: { 'Content-Type': 'application/json' },
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
    expect(orch.updateEnvFile).not.toHaveBeenCalled();
  });

  it('POST updates env content', async () => {
    vi.mocked(orch.updateEnvFile).mockResolvedValue({ version: 'v2' });

    const req = new NextRequest('http://localhost/api/env', {
      method: 'POST',
      body: JSON.stringify({ content: 'A: 2' }),
      headers: { 'Content-Type': 'application/json' },
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(orch.updateEnvFile).toHaveBeenCalledWith('A: 2', undefined);
  });

  it('POST passes the version on, and returns the new one', async () => {
    vi.mocked(orch.updateEnvFile).mockResolvedValue({ version: 'v2' });
    const res = await POST(
      new NextRequest('http://localhost/api/env', {
        method: 'POST',
        body: JSON.stringify({ content: 'A: 2', version: 'v1' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    expect(orch.updateEnvFile).toHaveBeenCalledWith('A: 2', 'v1');
    expect(await res.json()).toEqual({ success: true, version: 'v2' });
  });

  it('POST refuses an unusable version instead of saving without the check', async () => {
    const res = await POST(
      new NextRequest('http://localhost/api/env', {
        method: 'POST',
        body: JSON.stringify({ content: 'A: 2', version: 1 }),
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    expect(res.status).toBe(400);
    expect(orch.updateEnvFile).not.toHaveBeenCalled();
  });
});
