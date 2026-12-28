import { NextRequest, NextResponse } from 'next/server';
import { getServerLogBuffer, readLastSeq } from '@/lib/logBuffer';

export const runtime = 'nodejs';

/**
 * GET /api/logs/stream
 * Server-Sent Events stream of buffered Next.js server logs.
 *
 * Each event carries the entry's number as its ID. A client resumes after the last one it
 * got by passing it as `lastEventId` or in the `Last-Event-ID` header.
 */
export function GET(request: NextRequest) {
  const afterSeq = readLastSeq(request);

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let lastSeq = afterSeq;
      const sendNew = () => {
        for (const entry of getServerLogBuffer().snapshot({ afterSeq: lastSeq })) {
          controller.enqueue(
            encoder.encode(`id: ${entry.seq}\ndata: ${JSON.stringify(entry)}\n\n`),
          );
          lastSeq = entry.seq;
        }
      };

      // Initial replay
      sendNew();

      // Keep-alive ping (proxies/load balancers)
      const keepAlive = setInterval(() => {
        controller.enqueue(encoder.encode(`: ping\n\n`));
      }, 15000);

      // Poll-based follow (simple, reliable in Next.js)
      const follow = setInterval(sendNew, 1000);

      const onAbort = () => {
        clearInterval(keepAlive);
        clearInterval(follow);
        controller.close();
      };

      request.signal.addEventListener('abort', onAbort);
    },
  });

  return new NextResponse(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
