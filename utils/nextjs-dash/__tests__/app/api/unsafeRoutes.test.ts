import { globSync } from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

type Handler = (request: NextRequest) => Promise<Response>;

const UNSAFE_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'];
const apiRoot = path.resolve(import.meta.dirname, '../../../app/api');

// Discovered rather than listed, so a new route cannot skip the guard unnoticed.
const handlers: [string, string, Handler][] = [];
for (const file of globSync('**/route.ts', { cwd: apiRoot })) {
  const route = (await import(path.join(apiRoot, file))) as Record<string, Handler>;
  const url = `/api/${path.dirname(file).replaceAll('\\', '/')}`;
  for (const method of UNSAFE_METHODS) {
    if (route[method]) handlers.push([method, url, route[method]]);
  }
}

afterEach(() => vi.restoreAllMocks());

describe('state-changing API routes', () => {
  it('are discovered', () => {
    expect(handlers.map(([method, url]) => `${method} ${url}`)).toEqual(
      expect.arrayContaining(['POST /api/env', 'DELETE /api/logs']),
    );
  });

  it.each(handlers)('%s %s refuses a cross-site request', async (method, url, handler) => {
    const upstream = vi.spyOn(globalThis, 'fetch');
    const response = await handler(
      new NextRequest(`http://localhost:3001${url}`, {
        method,
        headers: { 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' },
        body: method === 'DELETE' ? undefined : '{}',
      }),
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ error: 'cross_origin_request' });
    expect(upstream).not.toHaveBeenCalled();
  });
});
