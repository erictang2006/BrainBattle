import type { NextConfig } from 'next';
import { config } from 'dotenv';
import { resolve } from 'node:path';
config({ path: resolve(process.cwd(), '../../.env'), quiet: true });
const nextConfig: NextConfig = {
  devIndicators: false,
  poweredByHeader: false,
  logging: { incomingRequests: false, browserToTerminal: false },
  transpilePackages: ['@brain/shared'],
  webpack(configuration) {
    // Shared ESM modules use .js specifiers while this workspace ships TS source.
    configuration.resolve.extensionAlias = {
      ...configuration.resolve.extensionAlias,
      '.js': ['.ts', '.tsx', '.js'],
    };
    return configuration;
  },
  async headers() {
    const base = [
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    ];
    return [
      { source: '/:path*', headers: base },
      // Invitation tokens are bearer secrets in the URL; never leak them through Referer.
      { source: '/invite/:token*', headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }] },
    ];
  },
  async rewrites() {
    return [
      {
        source: '/socket.io/:path*',
        destination: `${process.env.API_URL ?? 'http://127.0.0.1:4000'}/socket.io/:path*`,
      },
    ];
  },
};
export default nextConfig;
