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
