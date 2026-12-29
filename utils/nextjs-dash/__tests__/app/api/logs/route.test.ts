import { describe, expect, it, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { getServerLogBuffer } from '@/lib/logBuffer';

import { GET, DELETE } from '@/app/api/logs/route';

describe('/api/logs route', () => {
  beforeEach(() => {
    getServerLogBuffer().clear();
  });

  it('GET returns empty entries when buffer is empty', async () => {
    const req = new NextRequest('http://localhost/api/logs', { method: 'GET' });
    const res = await GET(req);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { entries: unknown[] };
    expect(json.entries).toEqual([]);
  });

  it('GET returns all buffered entries', async () => {
    const buffer = getServerLogBuffer();
    buffer.add({ ts: 100, level: 'info', source: 'server', message: 'one' });
    buffer.add({ ts: 200, level: 'warn', source: 'server', message: 'two' });

    const req = new NextRequest('http://localhost/api/logs', { method: 'GET' });
    const res = await GET(req);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { entries: { message: string }[] };
    expect(json.entries).toHaveLength(2);
    expect(json.entries[0].message).toBe('one');
    expect(json.entries[1].message).toBe('two');
  });

  it.each([
    ['only the entries after lastEventId', (seq: number) => `${seq}`, ['two']],
    ['everything for an invalid lastEventId', () => 'nope', ['one', 'two']],
  ])('GET returns %s', async (_case, id, expected) => {
    const buffer = getServerLogBuffer();
    buffer.add({ ts: 100, level: 'info', source: 'server', message: 'one' });
    buffer.add({ ts: 100, level: 'info', source: 'server', message: 'two' });
    const lastEventId = id(buffer.snapshot()[0].seq);

    const res = await GET(new NextRequest(`http://localhost/api/logs?lastEventId=${lastEventId}`));
    const json = (await res.json()) as { entries: { message: string }[] };
    expect(json.entries.map((e) => e.message)).toEqual(expected);
  });

  it('DELETE clears the buffer', async () => {
    const buffer = getServerLogBuffer();
    buffer.add({ ts: 100, level: 'info', source: 'server', message: 'msg' });

    const res = await DELETE(new NextRequest('http://localhost/api/logs', { method: 'DELETE' }));
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean };
    expect(json.ok).toBe(true);

    expect(buffer.snapshot()).toHaveLength(0);
  });
});
