import { z } from 'zod';

/**
 * The single definition of every environment variable. `next.config.ts` runs it on
 * every build and start, so a missing or misplaced value stops the app immediately.
 *
 * Error messages name the variable and never include its value: build logs are not
 * a safe place for secrets.
 */

const appEnv = z.enum(['local', 'staging', 'production']);

// Only modern publishable keys. A legacy anon key is a JWT that looks exactly like the
// legacy service_role key, so accepting JWTs would make that mistake undetectable.
const publishableKey = z
  .string()
  .regex(/^sb_publishable_[A-Za-z0-9_-]+$/, 'must be a Supabase publishable key');

// A Google OAuth client ID for a web application. Public by design: Google shows it to
// every visitor of the sign-in page. Not NEXT_PUBLIC_: the sign-in page reads it on each
// request, so it can change without a new build (the Apple audit starts without it).
const googleClientId = z
  .string()
  .regex(/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/, 'must be a Google OAuth client ID');

// Cloudflare Turnstile's site key (task 1.9e). Public by design, like the Google client ID,
// and read on each request. Locally and in CI, Cloudflare's always-passing test key is used
// when it is not set (see TURNSTILE_TEST_SITE_KEY); outside local it is required, because
// Supabase Auth refuses sign-ins without a Turnstile answer there.
const turnstileSiteKey = z
  .string()
  .regex(/^[0-3]x[0-9A-Za-z_-]{20,}$/, 'must be a Cloudflare Turnstile site key');

// The key the server signs device signals with (task 1.9d). A secret: never NEXT_PUBLIC_.
// The same value is stored in the database's Vault as device_signing_key
// (docs/DEVICE_SIGNALS_SETUP.md). Make one with: openssl rand -hex 32
const deviceSigningSecret = z.string().regex(/^[0-9a-f]{64}$/, 'must be 64 lowercase hex digits');

const schema = z.object({
  APP_ENV: appEnv,
  NEXT_PUBLIC_SUPABASE_URL: z.url('must be a URL'),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishableKey,
  // Optional: without it the sign-in page offers email only.
  GOOGLE_CLIENT_ID: googleClientId.optional(),
  // Hosted passkeys are disabled until Supabase has the approved RP ID and origin.
  PASSKEYS_ENABLED: z.enum(['true', 'false']).optional(),
  // "on" lets search engines index the landing and trust pages only (task 1.13); every
  // other page stays noindex. Off when unset, whatever APP_ENV says.
  SEARCH_INDEXING: z.enum(['on', 'off']).optional(),
  WEB3_ENABLED: z.enum(['true', 'false']).optional(),
  WEB3_DIRECT_DEPOSIT_ENABLED: z.enum(['true', 'false']).optional(),
  WALLETCONNECT_PROJECT_ID: z
    .string()
    .regex(/^[a-fA-F0-9]{32}$/)
    .optional(),
  // VAPID public key is passed only to the push settings page. The private key lives in Supabase.
  VAPID_PUBLIC_KEY: z
    .string()
    .regex(/^B[A-Za-z0-9_-]{86}$/, 'must be a VAPID P-256 public key')
    .optional(),
  // Optional locally: Cloudflare's test key stands in.
  TURNSTILE_SITE_KEY: turnstileSiteKey.optional(),
  // Optional locally: without it no device signal is recorded. Required on staging and production.
  DEVICE_SIGNING_SECRET: deviceSigningSecret.optional(),
  // Separate proof for the Cloudflare request transform; optional for direct hosting.
  CLOUDFLARE_PROXY_SECRET: z
    .string()
    .regex(/^[0-9a-f]{64}$/, 'must be 64 lowercase hex digits')
    .optional(),
});

export type Env = z.infer<typeof schema>;

export class EnvError extends Error {
  override readonly name = 'EnvError';
}

type RawEnv = Readonly<Record<string, string | undefined>>;

const PUBLIC_PREFIX = 'NEXT_PUBLIC_';

// Set by Vercel itself for framework detection. They hold no secrets.
const PLATFORM_PUBLIC_PREFIX = 'NEXT_PUBLIC_VERCEL_';

// Anything named NEXT_PUBLIC_* is compiled into the browser bundle.
const SECRET_SHAPES: readonly RegExp[] = [
  /sb_secret_/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /^postgres(?:ql)?:\/\//,
];

function publicVariableProblems(raw: RawEnv): string[] {
  const known = Object.keys(schema.shape);
  return Object.entries(raw)
    .filter(([name, value]) => name.startsWith(PUBLIC_PREFIX) && value)
    .flatMap(([name, value = '']) => {
      const problems: string[] = [];
      if (!known.includes(name) && !name.startsWith(PLATFORM_PUBLIC_PREFIX)) {
        problems.push(`${name}: is not declared in src/env/schema.ts and would reach the browser`);
      }
      if (SECRET_SHAPES.some((shape) => shape.test(value))) {
        problems.push(`${name}: looks like a secret and would reach the browser`);
      }
      return problems;
    });
}

function environmentProblems(env: Env, raw: RawEnv): string[] {
  const { hostname, protocol } = new URL(env.NEXT_PUBLIC_SUPABASE_URL);
  const isLoopback = hostname === '127.0.0.1' || hostname === 'localhost';
  const problems: string[] = [];

  if (env.APP_ENV !== 'local' && (protocol !== 'https:' || isLoopback)) {
    problems.push('NEXT_PUBLIC_SUPABASE_URL: must be a remote https URL outside local');
  }
  if (env.APP_ENV !== 'local' && !env.TURNSTILE_SITE_KEY) {
    problems.push('TURNSTILE_SITE_KEY: is required outside local');
  }
  if (env.APP_ENV !== 'local' && !env.DEVICE_SIGNING_SECRET) {
    problems.push('DEVICE_SIGNING_SECRET: is required outside local');
  }
  // A hosted deployment must say which environment it is, never fall back to local.
  if (env.APP_ENV === 'local' && raw.VERCEL) {
    problems.push('APP_ENV: cannot be "local" on Vercel');
  }
  return problems;
}

/** Next.js treats an empty variable as set; here it counts as missing. */
function withoutEmpty(raw: RawEnv): RawEnv {
  return Object.fromEntries(Object.entries(raw).filter(([, value]) => value?.trim()));
}

export function parseEnv(input: RawEnv): Env {
  const raw = withoutEmpty(input);
  const problems = publicVariableProblems(raw);
  const result = schema.safeParse(raw);

  if (result.success) {
    problems.push(...environmentProblems(result.data, raw));
  } else {
    for (const issue of result.error.issues) {
      const name = issue.path.join('.');
      problems.push(`${name}: ${raw[name] === undefined ? 'is missing' : 'is invalid'}`);
    }
  }

  if (problems.length > 0 || !result.success) {
    throw new EnvError(
      `Invalid environment variables:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`,
    );
  }
  return result.data;
}
