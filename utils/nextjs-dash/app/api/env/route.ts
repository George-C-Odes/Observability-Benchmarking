/**
 * Environment file API route.
 * Proxies requests to the Quarkus orchestrator service for .env file operations.
 */

import { NextRequest } from 'next/server';
import { getEnvFile, updateEnvFile } from '@/lib/orchestratorClient';
import { createScopedServerLogger } from '@/lib/scopedServerLogger';
import { okJson, errorJson } from '@/lib/apiResponses';
import { withApiRoute } from '@/lib/routeWrapper';

export const GET = withApiRoute({ name: 'ENV_API', quiet: true }, async function GET() {
  const serverLogger = createScopedServerLogger('ENV_API');
  serverLogger.debug('Fetching environment file from orchestrator');
  return okJson(await getEnvFile());
});

export const POST = withApiRoute(
  { name: 'ENV_API', quiet: true },
  async function POST(request: NextRequest) {
    const serverLogger = createScopedServerLogger('ENV_API');
    const body = (await request.json()) as { content?: unknown; version?: unknown };
    // Keep minimal sanity check, but let orchestrator enforce rules.
    if (typeof body.content !== 'string') {
      return errorJson(400, { error: 'content must be a string' });
    }

    // Dropping an unusable version would turn off the orchestrator's overwrite check.
    if (body.version !== undefined && typeof body.version !== 'string') {
      return errorJson(400, { error: 'version must be a string' });
    }

    const { version } = await updateEnvFile(body.content, body.version);
    serverLogger.debug('Successfully updated environment file');
    return okJson({ success: true, version });
  },
);
