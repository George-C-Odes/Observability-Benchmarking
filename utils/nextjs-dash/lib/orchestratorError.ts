/** A response from the orchestrator that was not successful. */
export class OrchestratorError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** The orchestrator's own error code and explanation, when it gave them. */
    readonly code?: string,
    readonly reason?: string,
  ) {
    super(message);
    this.name = 'OrchestratorError';
  }
}

/** The orchestrator gave no usable response at all. */
export class OrchestratorUnavailableError extends Error {
  constructor(operation: string, cause: unknown) {
    super(`Orchestrator ${operation} got no usable response: ${String(cause)}`, { cause });
    this.name = 'OrchestratorUnavailableError';
  }

  get timedOut(): boolean {
    return this.cause instanceof Error && this.cause.name === 'TimeoutError';
  }
}

function nonBlank(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

export async function readOrchestratorError(
  operation: string,
  response: Response,
): Promise<OrchestratorError> {
  const text = await response.text().catch(() => '');
  let body: { error?: unknown; message?: unknown } | null = null;
  try {
    body = JSON.parse(text);
  } catch {
    // Not every upstream error is JSON.
  }
  return new OrchestratorError(
    `Orchestrator ${operation} failed (${response.status}): ${text}`,
    response.status,
    nonBlank(body?.error),
    nonBlank(body?.message),
  );
}

/**
 * Translates a failed orchestrator call into the dashboard's own response, or returns null
 * for any other error. Rejections keep their status. Everything that the user's request did
 * not cause is a gateway error, including a refused API key, which is the dashboard's own.
 */
export function describeOrchestratorFailure(error: unknown) {
  if (error instanceof OrchestratorUnavailableError) {
    return error.timedOut
      ? {
          status: 504,
          error: 'orchestrator_timeout',
          message:
            'The orchestrator did not answer in time. Check the current state before trying again.',
        }
      : {
          status: 502,
          error: 'orchestrator_unreachable',
          message: 'The orchestrator could not be reached or gave an unreadable answer.',
        };
  }
  if (!(error instanceof OrchestratorError)) return null;

  const { status, code, reason } = error;
  if (status === 503 && code === 'orchestrator_busy') {
    return {
      status: 503,
      error: 'orchestrator_busy',
      message: 'Orchestrator is busy running another job. Try again shortly.',
    };
  }
  if (status === 401 || status === 403) {
    return {
      status: 502,
      error: 'orchestrator_auth_failed',
      message: "The orchestrator refused the dashboard's API key. Check ORCH_API_KEY.",
    };
  }
  if (status >= 400 && status < 500) {
    return {
      status,
      error: 'orchestrator_rejected',
      message: reason ?? `The orchestrator rejected the request (HTTP ${status}).`,
    };
  }
  return {
    status: 502,
    error: 'orchestrator_failed',
    message: reason ?? `The orchestrator failed (HTTP ${status}).`,
  };
}

/**
 * Explains why the orchestrator will not serve a job, or returns null when it
 * gave no definite answer. Only a definite answer may end a job in the UI: a job
 * can still be running while the orchestrator is slow or unreachable.
 */
export function describeJobRejection(error: unknown) {
  if (!(error instanceof OrchestratorError)) return null;
  if (error.status === 404) {
    return {
      status: 404,
      error: 'job_not_found',
      message: 'The orchestrator does not know this job. It may have restarted.',
    };
  }
  if (error.status === 409) {
    return { status: 409, error: 'stale_run', message: 'This job belongs to another run.' };
  }
  return null;
}
