import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useTimedPulse } from '@/app/hooks/useTimedPulse';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

function setup(initial: unknown) {
  const { result, rerender, unmount } = renderHook(({ trigger }) => useTimedPulse(trigger, 300), {
    initialProps: { trigger: initial },
  });
  return { result, unmount, change: (trigger: unknown) => rerender({ trigger }) };
}

it.each([
  ['a', 'b'],
  ['a', ''],
  [true, false],
  [1, 0],
  [null, 'a'],
])('is on for the given time after %j changes to %j', (from, to) => {
  const { result, change } = setup(from);
  advance(300);
  expect(result.current).toBe(false);
  change(to);
  advance(299);
  expect(result.current).toBe(true);
  advance(1);
  expect(result.current).toBe(false);
});

it.each([
  ['a', 'a'],
  ['a', null],
  ['a', undefined],
])('stays off when %j is followed by %j', (from, to) => {
  const { result, change } = setup(from);
  change(to);
  advance(1);
  expect(result.current).toBe(false);
});

it('starts over when the value changes again', () => {
  const { result, change } = setup(1);
  change(2);
  advance(200);
  change(3);
  advance(299);
  expect(result.current).toBe(true);
  advance(1);
  expect(result.current).toBe(false);
});

it.each([null, undefined])('ends at once when the value changes to %j', (to) => {
  const { result, change } = setup('a');
  change('b');
  advance(100);
  expect(result.current).toBe(true);
  change(to);
  advance(1);
  expect(result.current).toBe(false);
  advance(300);
  expect(result.current).toBe(false);
});

it('leaves no timer behind', () => {
  const { change, unmount } = setup(1);
  change(2);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});
