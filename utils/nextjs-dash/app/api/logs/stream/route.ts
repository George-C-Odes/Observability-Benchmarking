import { NextResponse, type NextRequest } from 'next/server';
import { getServerLogBuffer, readLastSeq } from '@/lib/logBuffer';
import { withApiRoute } from '@/lib/routeWrapper';

export const runtime = 'nodejs';

const POLL_MS = 1_000;
/** Keeps proxies from closing a quiet connection. */
const PING_MS = 15_000;

/**
 * GET /api/logs/stream
 * Server-Sent Events stream of buffered Next.js server logs.
 *
 * Each event carries the entry's number as its ID. A client resumes after the last one it
 * got by passing it as `lastEventId` or in the `Last-Event-ID` header.
 */
export const GET = withApiRoute(
  { name: 'LOGS_STREAM_API', quiet: true },
  function GET(request: NextRequest) {
    const encoder = new TextEncoder();
    let lastSeq = readLastSeq(request);
    let stop = () => {};

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        // A client that reads slowly gets the entries later, from the buffer.
        const canSend = () => (controller.desiredSize ?? 0) > 0;
        const sendNew = () => {
          if (!canSend()) return;
          for (const entry of getServerLogBuffer().snapshot({ afterSeq: lastSeq })) {
            controller.enqueue(
              encoder.encode(`id: ${entry.seq}\ndata: ${JSON.stringify(entry)}\n\n`),
            );
            lastSeq = entry.seq;
          }
        };
        const ping = setInterval(() => {
          if (canSend()) controller.enqueue(encoder.encode(`: ping\n\n`));
        }, PING_MS);
        const poll = setInterval(sendNew, POLL_MS);
        const onAbort = () => {
          stop();
          controller.close();
        };
        stop = () => {
          clearInterval(ping);
          clearInterval(poll);
          request.signal.removeEventListener('abort', onAbort);
        };

        request.signal.addEventListener('abort', onAbort);
        if (request.signal.aborted) onAbort();
        else sendNew();
      },
      cancel() {
        stop();
      },
    });

    return new NextResponse(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    });
  },
);
