import { okJson } from '@/lib/apiResponses';
import { withApiRoute } from '@/lib/routeWrapper';
import type { ServiceActionsRuntimeConfig } from '@/lib/runtimeConfigTypes';
import { isServiceActionsEnabled } from '@/lib/serviceActionFlags';
import { SERVICE_NAMES } from '@/lib/serviceCatalog';

/**
 * GET /api/service-actions/config
 * Runtime service-action feature flags. The client reads them once.
 */
export const GET = withApiRoute(
  { name: 'SERVICE_ACTIONS_CONFIG_API', quiet: true },
  function GET() {
    const payload: ServiceActionsRuntimeConfig = {
      enabled: Object.fromEntries(
        SERVICE_NAMES.map((name) => [name, isServiceActionsEnabled(name)]),
      ),
    };

    return okJson(payload, {
      headers: {
        'Cache-Control': 'no-store, max-age=0',
      },
    });
  },
);
