import { describe, expect, it } from 'vitest';
import { apiErrorReason, withReason } from '@/lib/apiError';

describe('apiErrorReason', () => {
  it('returns the message of one of our own error responses', () => {
    expect(apiErrorReason('{"error":"conflict","message":"Reload it first"}')).toBe(
      'Reload it first',
    );
  });

  it.each([
    undefined,
    { message: 'not text' },
    '',
    '<html>502 Bad Gateway</html>',
    'null',
    '"text"',
    '{}',
    '{"message":5}',
    '{"message":"  "}',
  ])('has no reason for %j', (body) => {
    expect(apiErrorReason(body)).toBeUndefined();
  });
});

describe('withReason', () => {
  it('adds the reason only when there is one', () => {
    expect(withReason('Failed to save', 'disk full')).toBe('Failed to save: disk full');
    expect(withReason('Failed to save', undefined)).toBe('Failed to save');
    expect(withReason('Failed to save', '')).toBe('Failed to save');
  });
});
