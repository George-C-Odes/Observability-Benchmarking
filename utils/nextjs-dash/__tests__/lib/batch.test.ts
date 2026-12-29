import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBatcher } from '@/lib/batch';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it('hands on together what arrives within the delay after the first item', () => {
  const flush = vi.fn();
  const batcher = createBatcher<number>(flush, 100);
  batcher.add(1, 2);
  vi.advanceTimersByTime(99);
  batcher.add(3);
  expect(flush).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  batcher.add(4);
  vi.advanceTimersByTime(100);
  expect(flush.mock.calls).toEqual([[[1, 2, 3]], [[4]]]);
});

it('drops everything that is waiting when canceled, and can be used again', () => {
  const flush = vi.fn();
  const batcher = createBatcher<number>(flush, 100);
  batcher.add(1);
  batcher.cancel();
  expect(vi.getTimerCount()).toBe(0);
  batcher.add(2);
  vi.advanceTimersByTime(100);
  expect(flush.mock.calls).toEqual([[[2]]]);
});
