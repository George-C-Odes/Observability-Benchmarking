/**
 * Collects items that arrive in quick succession and hands them on together, `delayMs` after
 * the first of them.
 */
export function createBatcher<T>(flush: (items: T[]) => void, delayMs: number) {
  let items: T[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  return {
    add(...more: T[]) {
      items.push(...more);
      timer ??= setTimeout(() => {
        const batch = items;
        items = [];
        timer = undefined;
        flush(batch);
      }, delayMs);
    },
    /** Drops what has not been handed on. */
    cancel() {
      clearTimeout(timer);
      timer = undefined;
      items = [];
    },
  };
}
