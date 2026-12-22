import { defineConfig, devices } from '@playwright/test';

import { STORAGE_STATE } from './e2e/storage-state';

const PORT = 3100;
// "localhost" and not 127.0.0.1: Next.js rewrites the latter to the former, and would then
// treat its own address as another site.
const baseURL = `http://localhost:${PORT}`;
const isCI = Boolean(process.env.CI);

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: isCI,
  // No retries: a test that passes only on a second try is a bug to fix, not to hide.
  retries: 0,
  workers: 2,
  reporter: isCI ? [['list'], ['github'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL, trace: 'retain-on-failure' },
  // Every page needs an account, so one is signed in first (e2e/auth.setup.ts) and shared.
  // Tests of signing in itself start without it. All of this needs the local Supabase
  // stack: `pnpm exec supabase start`, then .env.local with its URL and publishable key.
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    ...[
      { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'] } },
      { name: 'mobile-chromium', use: { ...devices['Pixel 7'] } },
      // WebKit is Safari's engine, not Safari itself. Real devices are still tested by hand.
      { name: 'mobile-webkit', use: { ...devices['iPhone 15'] } },
    ].map((project) => ({
      ...project,
      dependencies: ['setup'],
      use: { ...project.use, storageState: STORAGE_STATE },
    })),
  ],
  webServer: {
    // Always test the production build, on a port that cannot collide with `pnpm dev`.
    command: `pnpm build && pnpm start --hostname localhost --port ${PORT}`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 240_000,
  },
});
