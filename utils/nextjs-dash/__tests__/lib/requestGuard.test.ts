import { describe, expect, it } from 'vitest';
import { checkUnsafeRequest } from '@/lib/requestGuard';

function check(method: string, headers: Record<string, string>) {
  const rejection = checkUnsafeRequest({
    method,
    headers: new Headers({ host: 'localhost:3001', ...headers }),
  });
  return rejection?.status ?? 'allowed';
}

const json = { 'content-type': 'application/json' };

describe('checkUnsafeRequest', () => {
  it.each(['GET', 'HEAD', 'OPTIONS'])('leaves %s requests alone', (method) => {
    expect(check(method, { 'sec-fetch-site': 'cross-site' })).toBe('allowed');
  });

  it.each([
    // `same-site` includes other ports on localhost, such as Grafana on 3000.
    ['cross-site', 403],
    ['same-site', 403],
    ['unknown-value', 403],
    ['same-origin', 'allowed'],
    ['none', 'allowed'],
  ])('answers Sec-Fetch-Site: %s with %s', (site, expected) => {
    expect(check('POST', { ...json, 'sec-fetch-site': site })).toBe(expected);
  });

  it('trusts Fetch Metadata over a matching Origin', () => {
    const headers = { ...json, 'sec-fetch-site': 'cross-site', origin: 'http://localhost:3001' };
    expect(check('POST', headers)).toBe(403);
  });

  it.each([
    ['http://localhost:3001', 'allowed'],
    ['http://localhost:3000', 403],
    ['https://evil.example', 403],
    ['http://localhost:3001.evil.example', 403],
    ['null', 403],
  ])('falls back to Origin %s when Fetch Metadata is missing', (origin, expected) => {
    expect(check('POST', { ...json, origin })).toBe(expected);
  });

  it('allows non-browser clients, which send neither header', () => {
    expect(check('POST', json)).toBe('allowed');
  });

  it.each([
    ['application/json', 'allowed'],
    ['Application/JSON; charset=utf-8', 'allowed'],
    ['text/plain', 415],
    ['text/plain; application/json', 415],
    ['application/x-www-form-urlencoded', 415],
  ])('answers Content-Type %s with %s', (contentType, expected) => {
    expect(check('POST', { 'content-type': contentType })).toBe(expected);
  });

  it.each([
    ['POST', 415],
    ['PUT', 415],
    ['PATCH', 415],
    ['DELETE', 'allowed'],
  ])('answers %s without a content type with %s', (method, expected) => {
    expect(check(method, {})).toBe(expected);
  });

  it('still checks the origin of DELETE requests', () => {
    expect(check('DELETE', { 'sec-fetch-site': 'cross-site' })).toBe(403);
  });
});
