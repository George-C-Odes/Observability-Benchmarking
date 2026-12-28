import type { NextRequest } from 'next/server';

import { createScopedServerLogger } from '@/lib/scopedServerLogger';
import { envString } from '@/lib/env';
import { DEFAULT_LOGGING_RUNTIME_CONFIG } from '@/lib/loggingTypes';

import { getRequestId, withRequestContext } from './requestContext';
import { errorFromUnknown, errorJson } from './apiResponses';
import { describeOrchestratorFailure } from './orchestratorError';
import { checkUnsafeRequest } from './requestGuard';

export type ApiRouteContext = {
  requestId: string;
};

type Handler<TResponse> = (
  req: NextRequest,
  ctx: ApiRouteContext,
) => Promise<TResponse> | TResponse;

type WrapOpts = {
  name: string;
};

/**
 * Standard wrapper for Next.js route handlers:
 * - adds a per-request requestId (propagated via AsyncLocalStorage)
 * - logs start/end/error in a consistent way
 * - refuses state-changing requests from other origins before the handler runs
 * - translates failed orchestrator calls, so handlers need not catch them
 * - converts other thrown errors into our standard error JSON response
 */
function applyServerLoggingFromEnv() {
  {
    const raw = envString(
      'NEXTJS_DASH_SERVER_LOG_LEVEL',
      DEFAULT_LOGGING_RUNTIME_CONFIG.serverLogLevel,
    );
    const lvl = raw.trim().toLowerCase();
    if (
      lvl === 'debug' ||
      lvl === 'info' ||
      lvl === 'warn' ||
      lvl === 'error' ||
      lvl === 'silent'
    ) {
      globalThis.__NEXTJS_DASH_SERVER_LOG_LEVEL__ = lvl;
    }
  }

  {
    const raw = envString(
      'NEXTJS_DASH_SERVER_LOG_OUTPUT',
      DEFAULT_LOGGING_RUNTIME_CONFIG.serverLogOutput,
    );
    const mode = raw.trim().toLowerCase();
    if (mode === 'plain' || mode === 'json') {
      globalThis.__NEXTJS_DASH_SERVER_LOG_OUTPUT__ = mode;
    }
  }
}

export function withApiRoute<TResponse>(opts: WrapOpts, handler: Handler<TResponse>) {
  return async (req: NextRequest): Promise<TResponse> => {
    applyServerLoggingFromEnv();

    const incomingRid = req.headers.get('x-request-id') ?? undefined;

    return withRequestContext(async () => {
      const serverLogger = createScopedServerLogger(opts.name);
      const started = Date.now();
      const method = req.method;
      const url = req.nextUrl?.pathname ?? new URL(req.url).pathname;
      const requestId = getRequestId() ?? incomingRid ?? 'unknown-request-id';

      // Downgrade non-issue noisy endpoints to debug.
      const noisyPrefixes = new Set([
        'LOGGING_CONFIG_API',
        'HEALTH_API',
        'SCRIPT_RUNNER_CONFIG_API',
        'ENV_API',
        'APP_LOGS_CONFIG_API',
        'APP_HEALTH_API',
        'LOGS_API',
        'ORCH_STATUS_API',
      ]);
      const logLevel: 'debug' | 'info' = noisyPrefixes.has(opts.name) ? 'debug' : 'info';

      serverLogger[logLevel](`${method} ${url} start`, {
        requestId,
        ...(incomingRid ? { incomingRequestId: incomingRid } : {}),
      });

      const rejection = checkUnsafeRequest(req);
      if (rejection) {
        const { status, ...body } = rejection;
        serverLogger.warn(`${method} ${url} rejected`, { requestId, reason: body.error });
        return errorJson(status, body) as unknown as TResponse;
      }

      try {
        const ctx: ApiRouteContext = { requestId };
        const res = await handler(req, ctx);
        serverLogger[logLevel](`${method} ${url} ok`, {
          requestId,
          tookMs: Date.now() - started,
        });
        return res;
      } catch (e) {
        const failure = describeOrchestratorFailure(e);
        if (failure) {
          const { status, ...body } = failure;
          // Rejections and "busy" are ordinary answers; the rest needs attention.
          const level = status < 500 || status === 503 ? 'warn' : 'error';
          serverLogger[level](`${method} ${url} failed upstream`, e);
          return errorJson(status, body) as unknown as TResponse;
        }
        serverLogger.error(`${method} ${url} error`, e);
        // We deliberately always return our standard error response shape here.
        return errorFromUnknown(500, e, 'Internal Server Error') as unknown as TResponse;
      }
    }, incomingRid);
  };
}
