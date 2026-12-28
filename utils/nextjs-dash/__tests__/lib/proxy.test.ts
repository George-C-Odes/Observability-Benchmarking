import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import * as proxyModule from '@/proxy';

function send(host: string | null, path = '/api/env') {
  const headers = new Headers(host === null ? {} : { host });
  return proxyModule.proxy(new NextRequest(`http://localhost:3001${path}`, { headers }));
}

const passedOn = (response: Response) => response.headers.get('x-middleware-next') === '1';

describe('proxy', () => {
  it.each([
    'localhost:3001',
    'LOCALHOST:3001',
    'localhost',
    '127.0.0.1:3001',
    '[::1]:3001',
    // The orchestrator's health probe uses the Compose service name.
    'nextjs-dash:3001',
  ])('passes on requests for %s', (host) => {
    expect(passedOn(send(host))).toBe(true);
  });

  it.each([
    'evil.example:3001',
    'localhost.evil.example:3001',
    'nextjs-dash.evil.example',
    '192.168.1.10:3001',
    'not a host',
    '',
    null,
  ])('refuses requests for %s', async (host) => {
    const response = send(host);
    expect(passedOn(response)).toBe(false);
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: 'host_not_allowed' });
  });

  it('covers every path', () => {
    expect(proxyModule).not.toHaveProperty('config');
  });
});
