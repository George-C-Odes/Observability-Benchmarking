import { NextRequest } from 'next/server';
import { getJobStatusWithRunId } from '@/lib/orchestratorClient';
import { createScopedServerLogger } from '@/lib/scopedServerLogger';
import { errorJson, okJson } from '@/lib/apiResponses';
import { withApiRoute } from '@/lib/routeWrapper';
import { normalizeJobId } from '@/lib/jobRunner/model';
import { describeJobRejection } from '@/lib/orchestratorError';

/**
 * GET /api/orchestrator/status
 * Polls job status by jobId from the orchestrator.
 *
 * The Service Health tab uses it to follow its actions. The Script Runner follows its jobs
 * through the event stream instead.
 */
export const GET = withApiRoute(
  { name: 'ORCH_STATUS_API', quiet: true },
  async function GET(request: NextRequest) {
    const serverLogger = createScopedServerLogger('ORCH_STATUS_API');
    try {
      const { searchParams } = new URL(request.url);
      const jobId = normalizeJobId(searchParams.get('jobId'));
      if (!jobId) {
        return errorJson(400, { error: 'A valid jobId is required' });
      }

      const runId = searchParams.get('runId');

      serverLogger.debug('Fetching status for job', {
        jobId,
        runId: runId ?? null,
      });

      const statusResult = await getJobStatusWithRunId(jobId, runId ?? null);

      serverLogger.debug('Status received', {
        jobId,
        status: statusResult.status,
        runId: runId ?? null,
      });
      return okJson(statusResult);
    } catch (error: unknown) {
      const rejection = describeJobRejection(error);
      if (rejection) {
        const { status, ...body } = rejection;
        serverLogger.debug('Orchestrator rejected the status request', { status, ...body });
        return errorJson(status, body);
      }
      throw error;
    }
  },
);
