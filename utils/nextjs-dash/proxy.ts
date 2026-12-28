import { NextResponse, type NextRequest } from 'next/server';
import { isAllowedHost } from '@/lib/requestGuard';

/**
 * Runs before every request. It has no `matcher` on purpose, so that new pages
 * and routes, including those that skip `withApiRoute`, are always covered.
 */
export function proxy(request: NextRequest) {
  if (isAllowedHost(request.headers.get('host'))) return NextResponse.next();

  return NextResponse.json(
    { error: 'host_not_allowed', details: 'Open the dashboard through localhost.' },
    { status: 400 },
  );
}
