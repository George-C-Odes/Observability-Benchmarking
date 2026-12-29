import { afterEach, describe, expect, it, vi } from 'vitest';
import '@/__tests__/_helpers/mockOrchestratorConfig';

const mod = (await import('@/app/api/orchestrator/events/route')) as unknown as {
  GET: (req: Request) => Promise<Response>;
};
const { GET } = mod;

function makeSseResponseFromChunk(chunk: Uint8Array) {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(chunk);
    },
  });

  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

describe('/api/orchestrator/events route', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects missing jobs before making an upstream request', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const missing = await GET(new Request('http://localhost/api/orchestrator/events'));
    expect(missing.status).toBe(400);
    await expect(missing.json()).resolves.toEqual({ error: 'A valid jobId is required' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('answers preflight without opening an upstream stream', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const res = await GET(
      new Request('http://localhost/api/orchestrator/events?jobId=job-1&preflight=1'),
    );
    expect(res.status).toBe(204);
    expect(res.headers.get('cache-control')).toBe('no-store');
    await expect(res.text()).resolves.toBe('');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('preserves upstream chunks in order, correlation headers, and SSE buffering policy', async () => {
    const chunks = ['event: status\ndata: RUNNING\n\n', 'data: finished\n\n'];
    const upstream = new ReadableStream<Uint8Array>({
      start(controller) {
        chunks.forEach((chunk) => controller.enqueue(new TextEncoder().encode(chunk)));
        controller.close();
      },
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(upstream));
    const res = await GET(
      new Request('http://localhost/api/orchestrator/events?jobId=job-1&runId=current', {
        headers: { 'X-Request-Id': 'test-stream' },
      }),
    );
    await expect(res.text()).resolves.toBe(': connected jobId=job-1\n\n' + chunks.join(''));
    expect(fetchSpy).toHaveBeenCalledWith(
      'http://orchestrator:3002/v1/jobs/job-1/events?runId=current',
      {
        headers: {
          Accept: 'text/event-stream',
          Authorization: 'Bearer x',
          'X-Request-Id': 'test-stream',
        },
        signal: expect.any(AbortSignal),
      },
    );
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    expect(res.headers.get('x-request-id')).toBe('test-stream');
    expect(res.headers.get('x-accel-buffering')).toBe('no');
    expect(res.headers.get('cache-control')).toContain('no-store');
  });

  it.each([
    ['42', { 'Last-Event-ID': '42' }],
    ['', {}],
    ['-1', {}],
    ['1%0d%0aX-Injected:1', {}],
    ['9'.repeat(19), {}],
  ])('resumes after event ID %j only when it is valid', async (lastEventId, expected) => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(''));
    await GET(
      new Request(
        `http://localhost/api/orchestrator/events?jobId=job-1&lastEventId=${lastEventId}`,
        {
          headers: { 'X-Request-Id': 'test-stream' },
        },
      ),
    );
    expect(fetchSpy).toHaveBeenCalledWith('http://orchestrator:3002/v1/jobs/job-1/events', {
      headers: {
        Accept: 'text/event-stream',
        Authorization: 'Bearer x',
        'X-Request-Id': 'test-stream',
        ...expected,
      },
      signal: expect.any(AbortSignal),
    });
  });

  it('closes cleanly when upstream has no body', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null));
    const res = await GET(new Request('http://localhost/api/orchestrator/events?jobId=job-1'));
    await expect(res.text()).resolves.toBe(': connected jobId=job-1\n\n');
  });

  it('says that the orchestrator no longer knows the job', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('job expired', { status: 404 }),
    );
    const res = await GET(new Request('http://localhost/api/orchestrator/events?jobId=job-1'));
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toMatchObject({ jobId: 'job-1', error: 'job_not_found' });
  });

  it('returns a structured error when the upstream connection fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('connection refused'));
    const res = await GET(new Request('http://localhost/api/orchestrator/events?jobId=job-1'));
    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toMatchObject({ error: 'orchestrator_unreachable' });
  });

  it('reads from the orchestrator only as fast as the client does', async () => {
    let produced = 0;
    const upstream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          produced += 1;
          controller.enqueue(new TextEncoder().encode(`data: ${produced}\n\n`));
        },
      },
      { highWaterMark: 0 },
    );
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(upstream));
    const res = await GET(new Request('http://localhost/api/orchestrator/events?jobId=job-1'));
    const reader = res.body!.getReader();
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
    await settle();
    const ahead = produced;
    // Without the limit this source would never stop producing.
    expect(ahead).toBeLessThan(5);
    for (let i = 0; i < 10; i++) await reader.read();
    await settle();
    expect(produced).toBeGreaterThanOrEqual(9);
    expect(produced).toBeLessThan(10 + 5);
    await reader.cancel();
  });

  it('stops connecting when the client leaves', async () => {
    const client = new AbortController();
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason as Error));
        }),
    );
    const pending = GET(
      new Request('http://localhost/api/orchestrator/events?jobId=job-1', {
        signal: client.signal,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    client.abort();
    expect((await pending).status).toBe(499);
  });

  it('closes the client stream even when upstream cancellation rejects', async () => {
    const cancel = vi.fn().mockRejectedValue(new Error('Cancellation failed'));
    const upstream = new ReadableStream<Uint8Array>({ cancel });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(upstream));
    const controller = new AbortController();
    const req = new Request('http://localhost/api/orchestrator/events?jobId=job-1', {
      signal: controller.signal,
    });

    const res = await GET(req);
    const body = res.text();
    controller.abort();

    await expect(body).resolves.toBe(': connected jobId=job-1\n\n');
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('closes the client stream when an upstream read and final cancellation reject', async () => {
    const upstream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error('Upstream failed'));
      },
    });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(upstream));

    const res = await GET(new Request('http://localhost/api/orchestrator/events?jobId=job-1'));

    await expect(res.text()).resolves.toBe(': connected jobId=job-1\n\n');
  });

  it('does not throw when the client aborts while proxying upstream SSE', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    fetchSpy.mockResolvedValueOnce(
      makeSseResponseFromChunk(new TextEncoder().encode('data: hi\n\n')),
    );

    const req = new Request('http://localhost/api/orchestrator/events?jobId=job-1');
    const controller = new AbortController();

    const nextReq: Request = new Request(req, { signal: controller.signal });

    const res: Response = await GET(nextReq);
    expect(res.status).toBe(200);

    const rid = res.headers.get('x-request-id');
    if (rid !== null) {
      expect(rid).toBeTruthy();
    }

    const reader = res.body!.getReader();
    await reader.read();
    controller.abort();

    await reader.read().catch(() => undefined);

    expect(fetchSpy).toHaveBeenCalled();
  });
});
