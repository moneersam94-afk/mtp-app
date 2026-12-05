/**
 * Cloudflare Turnstile (task 1.9e): Supabase Auth asks for its answer before every sign-up,
 * password sign-in, email code and password reset, so no script can try them in bulk.
 */

/** Cloudflare's published test site key: the widget always passes, without a challenge. */
export const TURNSTILE_TEST_SITE_KEY = '1x00000000000000000000AA';

/**
 * The site key for the sign-in pages, read on each request. Locally Cloudflare's test key
 * stands in; outside local the environment check (src/env/schema.ts) requires a real one.
 */
export function turnstileSiteKey(): string {
  return process.env.TURNSTILE_SITE_KEY || TURNSTILE_TEST_SITE_KEY;
}
