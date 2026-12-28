import type { NextConfig } from 'next';

// The dashboard runs commands on one click, so no other page may frame it.
const securityHeaders = [
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
];

const nextConfig: NextConfig = {
  output: 'standalone',
  reactStrictMode: true,

  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },

  // The TypeScript 7 native checker (formerly `tsgo`) runs in the dedicated
  // quality-gate stage of Docker/CI and in the mandatory local prebuild check.
  // Skipping it here avoids repeating the strict check during `next build`.
  typescript: { ignoreBuildErrors: true },
};

export default nextConfig;
