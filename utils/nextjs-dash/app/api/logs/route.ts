import { NextRequest, NextResponse } from 'next/server';
import { getServerLogBuffer, readLastSeq } from '@/lib/logBuffer';
import { withApiRoute } from '@/lib/routeWrapper';

/**
 * GET /api/logs?lastEventId=...
 * Returns buffered Next.js server logs, or only those after the given entry.
 */
export function GET(request: NextRequest) {
  const entries = getServerLogBuffer().snapshot({ afterSeq: readLastSeq(request) });
  return NextResponse.json({ entries });
}

export const DELETE = withApiRoute({ name: 'LOGS_API' }, function DELETE() {
  getServerLogBuffer().clear();
  return NextResponse.json({ ok: true });
});
