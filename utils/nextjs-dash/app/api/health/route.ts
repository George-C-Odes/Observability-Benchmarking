import type { NextRequest } from 'next/server';
import { okJson } from '@/lib/apiResponses';
import { getServiceHealth } from '@/lib/orchestratorClient';
import { withApiRoute } from '@/lib/routeWrapper';

export const GET = withApiRoute(
  { name: 'HEALTH_API', quiet: true },
  async function GET(request: NextRequest) {
    const service = new URL(request.url).searchParams.get('service');
    return okJson(await getServiceHealth(service));
  },
);
