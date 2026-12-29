import type { NextRequest } from 'next/server';
import { okJson } from '@/lib/apiResponses';
import { getServerLogBuffer, readLastSeq } from '@/lib/logBuffer';
import { withApiRoute } from '@/lib/routeWrapper';

/**
 * GET /api/logs?lastEventId=...
 * Returns buffered Next.js server logs, or only those after the given entry.
 */
export const GET = withApiRoute({ name: 'LOGS_API', quiet: true }, (request: NextRequest) =>
  okJson({ entries: getServerLogBuffer().snapshot({ afterSeq: readLastSeq(request) }) }),
);

/** DELETE /api/logs: empties the buffer. */
export const DELETE = withApiRoute({ name: 'LOGS_API', quiet: true }, () => {
  getServerLogBuffer().clear();
  return okJson({ ok: true });
});
