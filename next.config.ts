import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  typedRoutes: true,
  // Project instructions live in CLAUDE.md, so Next.js must not generate its own AGENTS.md.
  agentRules: false,
};

export default nextConfig;
