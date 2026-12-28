import { NextRequest } from 'next/server';
import { okJson, errorJson } from '@/lib/apiResponses';
import { normalizeJobId } from '@/lib/jobRunner/model';
import { getJobStatusWithRunId } from '@/lib/orchestratorClient';
import { describeJobRejection } from '@/lib/orchestratorError';
import { withApiRoute } from '@/lib/routeWrapper';
import type { ApiRouteContext } from '@/lib/routeWrapper';
import { createScopedServerLogger } from '@/lib/scopedServerLogger';

/**
 * GET /api/orchestrator/events/meta
 * Tells the frontend whether a broken event stream is worth reopening, because
 * EventSource exposes neither the response status nor its headers.
 *
 * The orchestrator owns jobs and their run IDs, so it decides: 404 or 409 means
 * the stream is gone for good, 502 means the job may still be running.
 */
export const GET = withApiRoute(
  { name: 'ORCH_EVENTS_META_API' },
  async function GET(request: NextRequest, ctx: ApiRouteContext) {
    const serverLogger = createScopedServerLogger('ORCH_EVENTS_META_API');
    const { searchParams } = new URL(request.url);
    const jobId = normalizeJobId(searchParams.get('jobId'));
    const runId = searchParams.get('runId');
    const headers = { 'Cache-Control': 'no-store', 'X-Request-Id': ctx.requestId };

    if (!jobId) {
      return errorJson(400, { error: 'A valid jobId is required' }, { headers });
    }

    try {
      await getJobStatusWithRunId(jobId, runId);
    } catch (error: unknown) {
      const { status, ...body } = describeJobRejection(error) ?? {
        status: 502,
        error: 'orchestrator_unavailable',
        message: 'The orchestrator could not confirm the job.',
      };
      serverLogger.warn('Event stream check failed', { jobId, runId, status, error });
      return errorJson(status, body, { headers });
    }

    return okJson({ requestId: ctx.requestId, jobId, runId }, { headers });
  },
);
