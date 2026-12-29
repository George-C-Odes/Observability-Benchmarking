import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { envNumber, envString } from '@/lib/env';

describe('env helpers', () => {
  const saved = { ...process.env };

  beforeEach(() => {
    delete process.env.TEST_NUM;
    delete process.env.TEST_STR;
  });

  afterEach(() => {
    Object.assign(process.env, saved);
  });

  describe('envNumber', () => {
    it('returns default when env var is missing', () => {
      expect(envNumber('TEST_NUM', 42)).toBe(42);
    });

    it('returns default when env var is empty string', () => {
      process.env.TEST_NUM = '';
      expect(envNumber('TEST_NUM', 42)).toBe(42);
    });

    it('parses valid numbers', () => {
      process.env.TEST_NUM = '100';
      expect(envNumber('TEST_NUM', 42)).toBe(100);
    });

    it('returns default for non-numeric strings', () => {
      process.env.TEST_NUM = 'abc';
      expect(envNumber('TEST_NUM', 42)).toBe(42);
    });

    it('returns default when value is below 1', () => {
      process.env.TEST_NUM = '0';
      expect(envNumber('TEST_NUM', 42)).toBe(42);
    });
  });

  describe('envString', () => {
    it('returns default when env var is missing', () => {
      expect(envString('TEST_STR', 'fallback')).toBe('fallback');
    });

    it('returns default when env var is empty string', () => {
      process.env.TEST_STR = '';
      expect(envString('TEST_STR', 'fallback')).toBe('fallback');
    });

    it('returns env var value when set', () => {
      process.env.TEST_STR = 'hello';
      expect(envString('TEST_STR', 'fallback')).toBe('hello');
    });
  });
});
