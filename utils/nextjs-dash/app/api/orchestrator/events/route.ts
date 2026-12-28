import { NextRequest, NextResponse } from 'next/server';
import { orchestratorConfig } from '@/lib/config';
import { createScopedServerLogger } from '@/lib/scopedServerLogger';
import { errorFromUnknown, errorJson } from '@/lib/apiResponses';
import {
  describeJobRejection,
  describeOrchestratorFailure,
  OrchestratorUnavailableError,
  readOrchestratorError,
} from '@/lib/orchestratorError';
import { withApiRoute } from '@/lib/routeWrapper';
import type { ApiRouteContext } from '@/lib/routeWrapper';
import { normalizeEventId, normalizeJobId } from '@/lib/jobRunner/model';

async function cancelReader(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
  try {
    await reader.cancel();
  } catch {
    // Cancellation is best-effort, including when the upstream stream has failed.
  }
}

/**
 * GET /api/orchestrator/events
 * Streams job events from the orchestrator using Server-Sent Events (SSE)
 * This proxies the SSE stream from orchestrator to the browser.
 * `lastEventId` resumes the stream after that event instead of replaying the job.
 */
export const GET = withApiRoute(
  { name: 'ORCH_EVENTS_API' },
  async function GET(request: NextRequest, ctx: ApiRouteContext) {
    const serverLogger = createScopedServerLogger('ORCH_EVENTS_API');
    const { searchParams } = new URL(request.url);
    const jobId = normalizeJobId(searchParams.get('jobId'));
    const preflight = searchParams.get('preflight');
    const runId = searchParams.get('runId');
    const lastEventId = normalizeEventId(searchParams.get('lastEventId'));
    const requestId = ctx.requestId;
    const correlationOptions = requestId ? { headers: { 'X-Request-Id': requestId } } : undefined;

    try {
      if (!jobId) {
        return errorJson(400, { error: 'A valid jobId is required' }, correlationOptions);
      }

      serverLogger.debug('SSE request received', {
        jobId,
        runId: runId ?? null,
        preflight: Boolean(preflight),
      });

      if (preflight) {
        return new NextResponse(null, {
          status: 204,
          headers: {
            'Cache-Control': 'no-store',
            ...correlationOptions?.headers,
          },
        });
      }

      const url = `${orchestratorConfig.url}/v1/jobs/${jobId}/events${runId ? `?runId=${encodeURIComponent(runId)}` : ''}`;
      const operation = `GET /v1/jobs/${jobId}/events`;
      const response = await fetch(url, {
        headers: {
          Accept: 'text/event-stream',
          ...(lastEventId ? { 'Last-Event-ID': lastEventId } : {}),
          ...(requestId ? { 'X-Request-Id': requestId } : {}),
          ...(orchestratorConfig.apiKey
            ? { Authorization: `Bearer ${orchestratorConfig.apiKey}` }
            : {}),
        },
      }).catch((error: unknown) => {
        throw new OrchestratorUnavailableError(operation, error);
      });

      if (!response.ok) throw await readOrchestratorError(operation, response);

      // Create a new ReadableStream that proxies the orchestrator's stream.
      // Important: handle client aborts; otherwise, the controller may be closed while we're still enqueuing.
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          // Send an initial SSE comment to:
          // 1) verify the connection works immediately
          // 2) discourage intermediate buffering
          // 3) help clients detect we are connected
          try {
            controller.enqueue(new TextEncoder().encode(`: connected jobId=${jobId}\n\n`));
          } catch {
            // ignore
          }

          const reader = response.body?.getReader();
          if (!reader) {
            controller.close();
            return;
          }

          let closed = false;
          const safeClose = () => {
            if (closed) return;
            closed = true;
            try {
              controller.close();
            } catch {
              // ignore
            }
          };

          const onAbort = () => {
            serverLogger.debug('SSE client disconnected; canceling upstream reader', { jobId });
            void cancelReader(reader);
            safeClose();
          };

          request.signal.addEventListener('abort', onAbort);

          try {
            while (true) {
              // Stop ASAP if the client is gone.
              if (request.signal.aborted || closed) {
                break;
              }

              const { done, value } = await reader.read();
              if (done) break;

              try {
                controller.enqueue(value);
              } catch (error) {
                // This is typically "Controller is already closed" when the client disconnects.
                serverLogger.debug('SSE enqueue failed; closing stream', { jobId, error });
                break;
              }
            }
          } catch (error) {
            // Don't surface abort as an error.
            if (!request.signal.aborted) {
              serverLogger.error('Stream error', error);
            }
          } finally {
            request.signal.removeEventListener('abort', onAbort);
            void cancelReader(reader);
            safeClose();
          }
        },
      });

      // Return the stream with SSE headers
      return new NextResponse(stream, {
        headers: {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache, no-store, max-age=0, must-revalidate',
          Pragma: 'no-cache',
          Expires: '0',
          'X-Accel-Buffering': 'no',
          Connection: 'keep-alive',
          ...correlationOptions?.headers,
        },
      });
    } catch (error: unknown) {
      const failure = describeJobRejection(error) ?? describeOrchestratorFailure(error);
      if (failure) {
        const { status, ...body } = failure;
        serverLogger.warn('Orchestrator did not open the event stream', error);
        return errorJson(status, { ...body, jobId }, correlationOptions);
      }
      serverLogger.error('Error streaming events', error);
      return errorFromUnknown(500, error, 'Failed to stream job events');
    }
  },
);
