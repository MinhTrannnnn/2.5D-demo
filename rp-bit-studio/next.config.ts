import type { NextConfig } from 'next';
import { resolve } from 'node:path';

const api = process.env.STUDIO_API_URL ?? 'http://127.0.0.1:8790';

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: resolve(__dirname, '..'),
  devIndicators: false,
  experimental: { proxyTimeout: 50_000 },
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${api}/api/:path*` }];
  },
};

export default config;
