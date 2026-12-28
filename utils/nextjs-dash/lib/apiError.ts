/** The explanation in one of our own error responses, or undefined when it has none. */
export function apiErrorReason(bodyText: unknown): string | undefined {
  if (typeof bodyText !== 'string') return undefined;
  try {
    const message = (JSON.parse(bodyText) as { message?: unknown } | null)?.message;
    return typeof message === 'string' && message.trim() ? message : undefined;
  } catch {
    return undefined;
  }
}

/** Adds the reason to a user-facing failure text when there is one. */
export function withReason(text: string, reason: string | undefined): string {
  return reason ? `${text}: ${reason}` : text;
}
