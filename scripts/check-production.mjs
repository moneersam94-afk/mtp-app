/**
 * Builds and starts the app as production, and checks what must never be public there.
 * The values are placeholders: nothing real is contacted.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import path from 'node:path';

const PORT = 3102;
const origin = `http://localhost:${PORT}`;
const next = path.join('node_modules', 'next', 'dist', 'bin', 'next');
const env = {
  ...process.env,
  APP_ENV: 'production',
  NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_placeholder',
  // Made fresh for each run: production needs one, and none is ever written down.
  DEVICE_SIGNING_SECRET: randomBytes(32).toString('hex'),
  // Cloudflare's published test key, which always passes.
  TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
  // Production after launch: open to search engines, so the checks below also prove that
  // the app pages stay out of the index on their own.
  SEARCH_INDEXING: 'on',
};

const build = spawnSync(process.execPath, [next, 'build'], { env, stdio: 'inherit' });
if (build.status !== 0) process.exit(1);

const server = spawn(
  process.execPath,
  [next, 'start', '--hostname', 'localhost', '--port', String(PORT)],
  { env, stdio: ['ignore', 'ignore', 'inherit'] },
);

// Pages that need an account lead to the sign-in page (fetch follows the redirect).
const expectations = [
  ['/demo', 200, '/sign-in'],
  ['/en/real', 200, '/en/sign-in'],
  ['/sign-in', 200, '/sign-in'],
  ['/en/sign-in', 200, '/en/sign-in'],
  ['/design', 404],
  ['/en/design', 404],
];

const failures = [];
try {
  let up = false;
  for (let attempt = 0; attempt < 60 && !up && server.exitCode === null; attempt += 1) {
    up = await fetch(`${origin}/demo`).then(
      () => true,
      () => false,
    );
    if (!up) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!up) failures.push('the server did not start');

  for (const [url, expected, landing] of up ? expectations : []) {
    const response = await fetch(origin + url);
    const body = await response.text();
    if (response.status !== expected) failures.push(`${url}: ${response.status}, not ${expected}`);
    const landed = new URL(response.url).pathname;
    if (landing && landed !== landing) failures.push(`${url}: lands on ${landed}, not ${landing}`);
    // A 404 that still contains the page would leak it.
    if (expected === 404 && body.includes('99,999,999,999,999'))
      failures.push(`${url}: leaks content`);
    if (response.headers.has('x-robots-tag'))
      failures.push(`${url}: the whole site is hidden from search engines`);
    // Pages behind an account, and the sign-in page, are never listed.
    if (expected === 200 && !/<meta name="robots" content="noindex, nofollow"/.test(body))
      failures.push(`${url}: may be listed by search engines`);
  }
} finally {
  server.kill();
}

// Not process.exit(): on Windows it can crash while connections are still closing.
if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
} else {
  console.log('Production checks passed.');
}
