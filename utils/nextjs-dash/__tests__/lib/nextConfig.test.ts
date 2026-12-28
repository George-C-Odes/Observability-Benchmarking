import { expect, it } from 'vitest';
import nextConfig from '@/next.config';

it('protects every path against framing and MIME sniffing', async () => {
  const rules = await nextConfig.headers?.();
  expect(rules).toEqual([
    {
      source: '/:path*',
      headers: expect.arrayContaining([
        { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
      ]),
    },
  ]);
});
