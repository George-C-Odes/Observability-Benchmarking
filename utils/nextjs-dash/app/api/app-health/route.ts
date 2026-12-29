import packageJson from '@/package.json';
import { okJson } from '@/lib/apiResponses';
import { orchestratorConfig } from '@/lib/config';
import { withApiRoute } from '@/lib/routeWrapper';

async function isOrchestratorReady(): Promise<boolean> {
  try {
    const response = await fetch(`${orchestratorConfig.url}/q/health/ready`, {
      signal: AbortSignal.timeout(2_000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * GET /api/app-health
 * The dashboard is up if it can answer. The state of the orchestrator is only reported.
 */
export const GET = withApiRoute({ name: 'APP_HEALTH_API', quiet: true }, async function GET() {
  return okJson({
    status: 'UP',
    timestamp: new Date().toISOString(),
    application: packageJson.name,
    version: packageJson.version,
    checks: {
      api: 'UP',
      orchestrator: (await isOrchestratorReady()) ? 'UP' : 'DOWN',
    },
  });
});
