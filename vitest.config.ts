import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}', 'supabase/functions/**/*.test.ts', 'tools/**/*.test.ts'],
    // A test run that silently finds nothing must fail.
    passWithNoTests: false,
    restoreMocks: true,
  },
});
