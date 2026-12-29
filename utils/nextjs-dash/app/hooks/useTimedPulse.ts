'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Returns true for `durationMs` each time `trigger` changes. A change to null or undefined ends
 * the pulse instead.
 */
export function useTimedPulse(trigger: unknown, durationMs: number): boolean {
  const [on, setOn] = useState(false);
  const previousRef = useRef(trigger);

  useEffect(() => {
    if (trigger === previousRef.current) return;
    previousRef.current = trigger;

    const ends = trigger === null || trigger === undefined;
    const start = window.setTimeout(() => setOn(!ends), 0);
    const end = window.setTimeout(() => setOn(false), durationMs);
    return () => {
      window.clearTimeout(start);
      window.clearTimeout(end);
    };
  }, [trigger, durationMs]);

  return on;
}
