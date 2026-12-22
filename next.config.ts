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
  // Old addresses from before the redesign (step 2, the shell) keep working. Temporary
  // redirects: the structure may still change while the redesign goes on.
  redirects() {
    const moved: [string, string][] = [
      ['/demo', '/demo/wallet'],
      ['/real', '/real/wallet'],
      ['/demo/academy/:rest*', '/academy'],
      ['/demo/challenges/:rest*', '/challenges'],
      // Redesign step 10: notification settings are a section of the account.
      ['/account/notifications/preferences', '/account/settings/notifications'],
    ];
    return Promise.resolve(
      moved.flatMap(([source, destination]) => [
        { source, destination, permanent: false },
        { source: `/en${source}`, destination: `/en${destination}`, permanent: false },
      ]),
    );
  },
  headers() {
    // Hidden from search engines until the owner turns SEARCH_INDEXING on. Then each page's
    // own robots tag decides: only the landing and trust pages are indexable.
    return env.SEARCH_INDEXING === 'on'
      ? []
      : [{ source: '/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }] }];
  },
};

export default createNextIntlPlugin('./src/i18n/request.ts')(nextConfig);
