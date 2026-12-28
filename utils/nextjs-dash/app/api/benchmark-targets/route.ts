/**
 * Benchmark targets API route.
 * Proxies requests to the Quarkus orchestrator for benchmark-targets.txt file operations.
 * Follows Single Responsibility Principle — handles only benchmark targets HTTP proxying.
 */

import { NextRequest } from 'next/server';
import { getBenchmarkTargets, updateBenchmarkTargets } from '@/lib/orchestratorClient';
import { createScopedServerLogger } from '@/lib/scopedServerLogger';
import { okJson, errorJson } from '@/lib/apiResponses';
import { withApiRoute } from '@/lib/routeWrapper';

export const GET = withApiRoute({ name: 'BENCHMARK_TARGETS_API' }, async function GET() {
  const serverLogger = createScopedServerLogger('BENCHMARK_TARGETS_API');
  serverLogger.debug('Fetching benchmark targets from orchestrator');
  const data = await getBenchmarkTargets();
  return okJson(data);
});

export const POST = withApiRoute(
  { name: 'BENCHMARK_TARGETS_API' },
  async function POST(request: NextRequest) {
    const serverLogger = createScopedServerLogger('BENCHMARK_TARGETS_API');
    const body = (await request.json()) as { urls?: unknown; version?: unknown };
    if (!Array.isArray(body.urls)) {
      return errorJson(400, { error: 'urls must be an array of strings' });
    }

    const urls = body.urls;
    if (!urls.every((url) => typeof url === 'string' && url.length > 0)) {
      return errorJson(400, { error: 'urls must be an array of non-empty strings' });
    }

    // Dropping an unusable version would turn off the orchestrator's overwrite check.
    if (body.version !== undefined && typeof body.version !== 'string') {
      return errorJson(400, { error: 'version must be a string' });
    }

    const { version } = await updateBenchmarkTargets(urls as string[], body.version);
    serverLogger.debug('Successfully updated benchmark targets');
    return okJson({ success: true, version });
  },
);
