/**
 * Runs the owner's Apple audit tool (docs/design/APPLE.md) on the production build.
 *
 * The tool is extracted from that document into an ignored folder on every run, and each
 * part must match the checksum written next to it. So the document stays the only source,
 * the tool cannot be edited quietly, and no hooks are installed in the project.
 *
 * Every page needs an account (task 1.1), and the tool opens pages in its own browser
 * without one. So the tool talks to a small local proxy that adds the session of the test
 * account signed in by the end-to-end tests (e2e/.auth/user.json) to every request except
 * the sign-in page, and on admin pages the session of the owner they sign in with an
 * authenticator (e2e/.auth/admin.json). The app itself has no way around signing in.
 *
 * Google's sign-in button is left out: Google does not allow its button to be restyled, and
 * it misses two rules (a 40 px target, and its own CSS removes the focus ring). The owner
 * approved this exception on 2026-12-03. The server starts without GOOGLE_CLIENT_ID, so
 * the sign-in page is audited with email only; the end-to-end tests cover the button.
 *
 * Usage: pnpm audit:apple   (after pnpm build and pnpm e2e, with the local Supabase running)
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const SOURCE = 'docs/design/APPLE.md';
// The tool expects to live exactly two levels below the project root.
const TARGET = path.join('.cache', 'apple');
const PARTS = ['hooks/lib.mjs', 'tools/apple-audit.mjs', 'tools/page-checks.mjs'];
const PORT = 3101;
const APP_PORT = 3102;
const ORIGIN = `http://localhost:${PORT}`;
// One screen of each kind, in both languages. Every screen shares the same frame. The
// forms with money or documents, and the admin screens, are listed one by one.
const ROUTES = [
  '/demo/wallet',
  '/en/real/wallet',
  '/real/casino',
  '/en/academy',
  '/account',
  '/account/settings',
  '/en/demo/nothing-here',
  '/design',
  '/en/design',
  '/sign-in',
  '/en/sign-in',
  '/sign-up',
  '/en/account/settings/security',
  '/real/wallet/withdraw',
  '/en/real/wallet/deposit',
  '/real/wallet/history',
  '/en/account/settings/identity',
  '/account/settings/profile',
  '/en/account/notifications',
  '/account/notifications/preferences',
  '/admin/trades',
  '/en/admin/withdrawals',
  '/admin/kyc',
  '/en/admin/subscribers',
];
const STORAGE_STATE = path.join('e2e', '.auth', 'user.json');
const ADMIN_STORAGE_STATE = path.join('e2e', '.auth', 'admin.json');
const ADMIN_PATH = /^\/(en\/)?admin(\/|\?|$)/;
const AUDIT_LIMIT_MINUTES = 10;

function extract() {
  const text = readFileSync(SOURCE, 'utf8').replaceAll('\r\n', '\n');
  rmSync(TARGET, { recursive: true, force: true });

  for (const name of PARTS) {
    const start = text.indexOf(`<!-- apple:file path="${name}" sha256="`);
    if (start < 0) throw new Error(`${name} was not found in ${SOURCE}`);
    const section = text.slice(start, text.indexOf('<!-- apple:end-file -->', start));
    const expected = /sha256="([0-9a-f]{64})"/.exec(section)?.[1];
    const open = '\n~~~~~js\n';
    const body = section.slice(section.indexOf(open) + open.length, section.lastIndexOf('~~~~~\n'));
    const actual = createHash('sha256').update(body).digest('hex');
    if (actual !== expected) throw new Error(`${name} does not match its checksum`);

    const file = path.join(TARGET, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, body);
  }
  writeFileSync(
    path.join(TARGET, 'config.json'),
    JSON.stringify({ url: ORIGIN, routes: ROUTES }, null, 2),
  );
}

async function isUp(port) {
  try {
    return (await fetch(`http://localhost:${port}${ROUTES[0]}`)).status < 500;
  } catch {
    return false;
  }
}

/** A test account's session cookies, as one Cookie header. */
function sessionCookie(file) {
  if (!existsSync(file)) {
    throw new Error(`${file} is missing. Run pnpm e2e first: it signs in the test accounts.`);
  }
  const { cookies } = JSON.parse(readFileSync(file, 'utf8'));
  return cookies
    .filter(({ name }) => name.startsWith('sb-'))
    .map(({ name, value }) => `${name}=${value}`)
    .join('; ');
}

/** Forwards every request to the app, signed in except on the sign-in and sign-up pages. */
function signedInProxy(cookie, adminCookie) {
  return http.createServer((request, response) => {
    const headers = { ...request.headers, host: `localhost:${APP_PORT}` };
    const url = request.url ?? '';
    if (!/^\/(en\/)?sign-(in|up)(\?|$)/.test(url)) {
      const session = ADMIN_PATH.test(url) ? adminCookie : cookie;
      headers.cookie = [headers.cookie, session].filter(Boolean).join('; ');
    }
    // A request that breaks halfway must still end: the tool's browser would otherwise
    // wait on it forever. No shared connections, and no answer after 30 seconds is a failure.
    const fail = () => {
      if (response.headersSent) response.destroy();
      else response.writeHead(502).end();
    };
    const upstream = http.request(
      {
        host: 'localhost',
        port: APP_PORT,
        path: request.url,
        method: request.method,
        headers,
        agent: false,
        timeout: 30_000,
      },
      (answer) => {
        response.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.on('error', fail);
        answer.pipe(response);
      },
    );
    upstream.on('timeout', () => upstream.destroy(new Error('No answer within 30 seconds')));
    upstream.on('error', fail);
    request.on('error', () => upstream.destroy());
    request.pipe(upstream);
  });
}

extract();
const cookie = sessionCookie(STORAGE_STATE);
const adminCookie = sessionCookie(ADMIN_STORAGE_STATE);
for (const port of [PORT, APP_PORT]) {
  if (await isUp(port))
    throw new Error(`Port ${port} is already in use; another build would be audited`);
}

const next = path.join('node_modules', 'next', 'dist', 'bin', 'next');
const server = spawn(
  process.execPath,
  [next, 'start', '--hostname', 'localhost', '--port', String(APP_PORT)],
  // An empty value wins over .env.local and counts as not set.
  { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, GOOGLE_CLIENT_ID: '' } },
);
const proxy = signedInProxy(cookie, adminCookie).listen(PORT, 'localhost');

let status = 1;
try {
  let up = false;
  for (let attempt = 0; attempt < 60 && !up && server.exitCode === null; attempt += 1) {
    up = await isUp(APP_PORT);
    if (!up) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!up) throw new Error('The production server did not start. Run pnpm build first.');

  const tool = path.join(TARGET, 'tools', 'apple-audit.mjs');
  const report = path.join('.cache', 'apple-report.md');
  // Not spawnSync: the proxy runs in this process and must keep answering meanwhile.
  const audit = spawn(process.execPath, [tool, ORIGIN, '--out', report], { stdio: 'inherit' });
  // A normal run takes about three minutes. A hung run fails clearly instead of holding
  // CI until its own time limit.
  const limit = setTimeout(() => {
    console.error(`The Apple audit did not finish in ${AUDIT_LIMIT_MINUTES} minutes; stopped.`);
    audit.kill('SIGKILL');
  }, AUDIT_LIMIT_MINUTES * 60_000);
  status = await new Promise((resolve) => audit.on('exit', (code) => resolve(code ?? 1)));
  clearTimeout(limit);
} finally {
  proxy.close();
  server.kill();
}
process.exit(status);
