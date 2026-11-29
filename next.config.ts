import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

import { parseEnv } from './src/env/schema';

// Runs on dev, build and start: an invalid environment never gets as far as serving a page.
const env = parseEnv(process.env);

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  typedRoutes: true,
  // Project instructions live in CLAUDE.md, so Next.js must not generate its own AGENTS.md.
  agentRules: false,
  headers() {
    // Only production may ever appear in search engines.
    return env.APP_ENV === 'production'
      ? []
      : [{ source: '/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }] }];
  },
};

export default createNextIntlPlugin('./src/i18n/request.ts')(nextConfig);
