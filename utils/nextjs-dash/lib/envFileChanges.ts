/** Tells other parts of the page that compose/.env was saved, since tabs stay mounted. */
const listeners = new Set<() => void>();

export function notifyEnvFileSaved(): void {
  listeners.forEach((listener) => listener());
}

/** @returns a function that removes the listener */
export function subscribeEnvFileSaved(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
