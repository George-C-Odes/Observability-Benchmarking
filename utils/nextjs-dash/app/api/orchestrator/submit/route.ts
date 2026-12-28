import { NextRequest } from 'next/server';
import { submitCommandWithRunId } from '@/lib/orchestratorClient';
import { createScopedServerLogger } from '@/lib/scopedServerLogger';
import { errorJson, okJson } from '@/lib/apiResponses';
import { withApiRoute } from '@/lib/routeWrapper';

/**
 * POST /api/orchestrator/submit
 * Submits a command to the orchestrator and returns the jobId immediately
 */
export const POST = withApiRoute(
  { name: 'ORCH_SUBMIT_API' },
  async function POST(request: NextRequest, ctx) {
    const serverLogger = createScopedServerLogger('ORCH_SUBMIT_API');
    const body = (await request.json().catch(() => null)) as null | {
      command?: string;
      runId?: string;
    };
    const command = body?.command;
    const runId = body?.runId;
    if (!command) {
      return errorJson(400, { error: 'command is required' });
    }

    serverLogger.debug('Submit request received', {
      hasRunId: Boolean(runId),
      runId: runId ?? null,
    });

    serverLogger.debug('Submitting command to orchestrator', { runId: runId ?? null });
    const result = await submitCommandWithRunId(command, runId ?? null);

    const jobId = result?.jobId;
    if (!jobId) {
      serverLogger.warn('Orchestrator submit returned no jobId', { result });
      return errorJson(502, {
        error: 'orchestrator_submit_failed',
        message: 'No jobId returned from orchestrator.',
      });
    }

    serverLogger.debug('Job submitted', {
      jobId,
      runId: runId ?? null,
      requestId: ctx.requestId,
    });
    return okJson({ jobId, requestId: ctx.requestId });
  },
);
