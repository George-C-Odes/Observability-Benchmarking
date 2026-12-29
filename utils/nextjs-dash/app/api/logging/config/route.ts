import { okJson } from '@/lib/apiResponses';
import { readLoggingConfig } from '@/lib/loggingConfig';
import { withApiRoute } from '@/lib/routeWrapper';

/**
 * GET /api/logging/config
 * Runtime logging configuration. The client reads it once.
 */
export const GET = withApiRoute({ name: 'LOGGING_CONFIG_API', quiet: true }, function GET() {
  return okJson(readLoggingConfig(), {
    headers: {
      'Cache-Control': 'no-store, max-age=0',
    },
  });
});
