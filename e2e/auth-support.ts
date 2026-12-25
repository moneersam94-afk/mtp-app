import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

import { expect, type BrowserContext, type Page } from '@playwright/test';
import { createClient, type Session } from '@supabase/supabase-js';
import { type TOTP } from 'otpauth';

import type { Locale } from '../src/i18n/routing';
import { localized, messages } from './support';

/**
 * Helpers for tests that sign in. They need the local Supabase stack (`supabase start`):
 * Auth, the database and Mailpit, which catches every email the local Auth sends.
 */

export { STORAGE_STATE } from './storage-state';

const env = parseEnv(readFileSync('.env.local', 'utf8'));
const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL!;
const publishableKey = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
export const googleClientId = env.GOOGLE_CLIENT_ID || undefined;
const MAILPIT = 'http://127.0.0.1:54324';

/**
 * The local Edge runtime boots each function on its first request, which on a cold CI machine
 * can answer 502. Send every function one request that its own code refuses (nothing is read
 * from a market, written or sent), and count it as awake only when the answer is the
 * function's own: a preflight or a gateway's 401 never starts the worker. A function that does
 * not wake is reported as a warning, not a failure: the tests that need it still fail.
 */
export async function warmUpEdgeFunctions(userToken: string, waitMs = 60_000) {
  const user = { authorization: `Bearer ${userToken}` };
  // An origin from the local WEB3_ALLOWED_ORIGINS; web3-auth answers nothing without one.
  const origin = { origin: 'http://localhost:3100' };
  const badInput = '{"error":"bad_input"}';
  const probes = [
    // A quote without a symbol stops before any price is fetched.
    {
      name: 'house-trading',
      headers: user,
      body: '{"action":"quote"}',
      status: 400,
      own: badInput,
    },
    // Not an order: refused while reading the command, before any price is fetched.
    { name: 'demo-trading', headers: user, body: '{}', status: 400, own: badInput },
    // Neither a login nor a link.
    { name: 'web3-auth', headers: origin, body: '{}', status: 400, own: '{"status":"invalid"}' },
    // Without the scheduler's token the market run never starts.
    { name: 'house-market', headers: {}, body: '{}', status: 401, own: 'Unauthorized' },
    { name: 'demo-market', headers: {}, body: '{}', status: 401, own: 'Unauthorized' },
  ];
  const timings = await Promise.all(
    probes.map(async ({ name, headers, body, status, own }) => {
      const started = Date.now();
      let last = 'no answer';
      while (Date.now() - started < waitMs) {
        try {
          const answer = await fetch(`${supabaseUrl}/functions/v1/${name}`, {
            method: 'POST',
            headers: { apikey: publishableKey, 'content-type': 'application/json', ...headers },
            body,
            signal: AbortSignal.timeout(30_000),
          });
          const text = await answer.text();
          if (answer.status === status && text === own) return `${name} ${Date.now() - started} ms`;
          last = `${answer.status} ${text.slice(0, 80)}`;
        } catch (error) {
          last = error instanceof Error ? error.message : String(error);
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      console.warn(`::warning::edge function ${name} did not wake, last answer: ${last}`);
      return `${name} did not wake`;
    }),
  );
  console.warn(`::notice::edge warm-up: ${timings.join(', ')}`);
}

/**
 * The password of every test account. A test value for the local stack only; it passes the
 * app's rules (12 characters, not a common password).
 */
export const TEST_PASSWORD = 'violet harbor lantern 42';

/**
 * What Cloudflare's test site key answers. The local and CI Auth uses Cloudflare's test
 * secret (supabase/config.toml), which accepts it.
 */
export const TURNSTILE_TEST_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX';

/** Every test account has its own address, so tests never wait for each other's codes. */
export function newEmail(label: string): string {
  return `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
}

type MailpitMessage = { ID: string; Created: string };

// Emails whose code was already read. An account made a moment ago leaves its confirmation
// email inside the `since` margin, and its code must not be taken for the next one.
const readEmails = new Set<string>();

/** The six-digit code of the newest unread email sent to this address after `since`. */
export async function readCode(email: string, since: Date): Promise<string> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const search = await fetch(
      `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`,
    );
    const { messages: found } = (await search.json()) as { messages: MailpitMessage[] };
    const latest = found.find(
      (message) => new Date(message.Created) >= since && !readEmails.has(message.ID),
    );
    if (latest) {
      const message = (await (await fetch(`${MAILPIT}/api/v1/message/${latest.ID}`)).json()) as {
        Text: string;
      };
      const code = /\b(\d{6})\b/.exec(message.Text)?.[1];
      if (code) {
        readEmails.add(latest.ID);
        return code;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`No code arrived for ${email}`);
}

/** Runs SQL as the database owner on the local stack and returns the first value. */
export function sql(query: string): string {
  return execFileSync(
    'psql',
    ['-h', '127.0.0.1', '-p', '54322', '-U', 'postgres', '-d', 'postgres', '-Atq', '-c', query],
    // The fixed password of the throwaway local database.
    { encoding: 'utf8', env: { ...process.env, PGPASSWORD: 'postgres' } },
  ).trim();
}

export const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;

export function profileOf(email: string): {
  code: string;
  referrerCode: string;
  settled: boolean;
} {
  const [code = '', referrerCode = '', settled = ''] = sql(
    `select p.referral_code, coalesce(r.referral_code, ''), p.referral_settled_at is not null
     from public.profiles p
     join auth.users u on u.id = p.id
     left join public.profiles r on r.id = p.referrer_id
     where u.email = ${quote(email)}`,
  ).split('|');
  return { code, referrerCode, settled: settled === 't' };
}

/** Whether an account with this email exists. */
export const accountExists = (email: string) =>
  sql(`select count(*) from auth.users where email = ${quote(email)}`) === '1';

/**
 * Creates an account (a password, then the emailed code) or signs it in with its password,
 * without a browser, as the API would.
 */
export async function apiSession(email: string): Promise<Session> {
  const supabase = createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const options = { captchaToken: TURNSTILE_TEST_TOKEN };
  if (accountExists(email)) {
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password: TEST_PASSWORD,
      options,
    });
    if (error || !data.session) throw error ?? new Error('No session');
    return data.session;
  }
  const since = new Date(Date.now() - 1000);
  const { error } = await supabase.auth.signUp({ email, password: TEST_PASSWORD, options });
  if (error) throw error;
  const { data, error: verifyError } = await supabase.auth.verifyOtp({
    email,
    token: await readCode(email, since),
    type: 'signup',
  });
  if (verifyError || !data.session) throw verifyError ?? new Error('No session');
  return data.session;
}

/** The access token of the browser's own session, read from its cookies. */
export async function accessTokenOf(context: BrowserContext) {
  const parts = (await context.cookies())
    .filter((cookie) => /^sb-.+-auth-token(\.\d+)?$/.test(cookie.name))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
    .map((cookie) => cookie.value)
    .join('');
  const session = JSON.parse(
    Buffer.from(parts.replace(/^base64-/, ''), 'base64url').toString('utf8'),
  ) as Session;
  return session.access_token;
}

/** A client acting with the browser's own session. */
export async function clientOfPage(context: BrowserContext) {
  const token = await accessTokenOf(context);
  return createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}

/**
 * Google's script, replaced in every test: the tests never reach Google. The stand-in
 * renders a button that hands the page a fake credential, and keeps the options the page
 * passed, so a test can check the nonce.
 */
export async function standInForGoogle(
  context: BrowserContext,
  credential = 'stand-in-credential',
) {
  await context.route('https://accounts.google.com/**', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `window.google = { accounts: { id: {
        initialize(options) { window.__googleOptions = options; },
        renderButton(parent) {
          const button = document.createElement('button');
          button.type = 'button';
          button.textContent = 'Google (stand-in)';
          button.onclick = () => window.__googleOptions.callback({
            credential: window.__googleCredential ?? ${JSON.stringify(credential)},
          });
          parent.replaceChildren(button);
        },
      } } };`,
    }),
  );
}

/**
 * Cloudflare's Turnstile script, replaced on this page: the tests never reach Cloudflare.
 * The stand-in answers every widget with the test token, again after each reset.
 */
const turnstilePages = new WeakSet<Page>();
export async function standInForTurnstile(page: Page) {
  if (turnstilePages.has(page)) return;
  turnstilePages.add(page);
  await page.route('https://challenges.cloudflare.com/**', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `(() => {
        const widgets = new Map();
        let last = 0;
        const answer = (id) => setTimeout(() => widgets.get(id)?.callback(${JSON.stringify(TURNSTILE_TEST_TOKEN)}), 50);
        window.turnstile = {
          render(parent, options) {
            const id = 'stand-in-' + ++last;
            widgets.set(id, options);
            answer(id);
            return id;
          },
          reset(id) { answer(id); },
          remove(id) { widgets.delete(id); },
        };
      })();`,
    }),
  );
}

const auth = (locale: Locale) => messages[locale].auth;

/** Waits until a send button submits: the page runs and Turnstile has answered. */
export async function expectSendable(page: Page, name: string) {
  const button = page.getByRole('button', { name, exact: true });
  await expect(button).toHaveAttribute('type', 'submit');
  await expect(button).toBeEnabled();
}

/** Opens the sign-in page and waits until its form works. */
export async function openSignIn(page: Page, locale: Locale, from?: string) {
  await standInForTurnstile(page);
  await page.goto(from ?? localized(locale, '/sign-in'));
  await expectSendable(page, auth(locale).signIn.submit);
}

/** Opens the sign-up page (or an invitation link, which leads there) and waits until it works. */
export async function openSignUp(page: Page, locale: Locale, from?: string) {
  await standInForTurnstile(page);
  await page.goto(from ?? localized(locale, '/sign-up'));
  await expect(page).toHaveURL(/\/sign-up(\?|$)/);
  await expectSendable(page, auth(locale).signUp.submit);
}

/** The password field itself; "exact" leaves out the switch that shows it. */
export const passwordField = (page: Page, label: string) => page.getByLabel(label, { exact: true });

/** A username no other test account has (task 1.9c). */
export function newUsername(label = 'user'): string {
  return `${label}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.slice(
    0,
    20,
  );
}

/**
 * Chooses a username when the page is the welcome page, which a new account sees before any
 * other (task 1.9c), and waits until it has led on. Elsewhere it does nothing.
 */
export async function passWelcome(page: Page, locale: Locale, username = newUsername()) {
  if (!new URL(page.url()).pathname.endsWith('/welcome')) return;
  const t = messages[locale].profile;
  await expect(page.getByRole('heading', { name: t.welcome.title })).toBeVisible();
  // Typed or pressed before the form runs, the name would be lost (seen in WebKit).
  await expectSendable(page, t.welcome.submit);
  await page.getByLabel(t.username.label, { exact: true }).fill(username);
  await page.getByRole('button', { name: t.welcome.submit }).click();
  await page.waitForURL((url) => !url.pathname.endsWith('/welcome'));
}

/**
 * Waits until the sign-in has led somewhere: away from the sign-in page, or to a step that
 * stays on it (the authenticator code, or an unknown referral code). Then passes the
 * welcome page of a new account, unless the test checks that page itself.
 */
async function afterSignIn(page: Page, locale: Locale, stopAtWelcome: boolean) {
  const t = auth(locale);
  const left = page
    .waitForURL((url) => !/\/sign-(in|up)$/.test(url.pathname))
    .then(() => true)
    .catch(() => false);
  const held = page
    .getByRole('heading', { name: t.signIn.secondFactorTitle })
    .or(page.getByText(t.referral.invalidTitle))
    .waitFor()
    .then(() => false)
    .catch(() => false);
  if (!(await Promise.race([left, held]))) return;
  if (!stopAtWelcome) await passWelcome(page, locale);
}

/**
 * Signs in as a person would: a new address creates its account on the sign-up page (a
 * password, then the emailed code); a known one signs in with its password.
 */
export async function signInWithEmail(
  page: Page,
  locale: Locale,
  email: string,
  options: {
    referralCode?: string;
    from?: string;
    expectedReferralCode?: string;
    stopAtWelcome?: boolean;
  } = {},
) {
  const t = auth(locale);
  if (accountExists(email)) {
    await openSignIn(page, locale, options.from);
    await page.getByLabel(t.signIn.email).fill(email);
    await passwordField(page, t.password.label).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: t.signIn.submit, exact: true }).click();
    await afterSignIn(page, locale, options.stopAtWelcome ?? false);
    return;
  }
  await openSignUp(page, locale, options.from);
  await page.getByLabel(t.signIn.email).fill(email);
  await passwordField(page, t.password.label).fill(TEST_PASSWORD);
  const referral = page.getByLabel(t.signIn.referralCode);
  if (options.expectedReferralCode !== undefined) {
    await expect(referral).toHaveValue(options.expectedReferralCode);
  }
  if (options.referralCode !== undefined) await referral.fill(options.referralCode);
  const since = new Date(Date.now() - 1000);
  await page.getByRole('button', { name: t.signUp.submit, exact: true }).click();
  await expect(page.getByRole('heading', { name: t.codeTitles.signup })).toBeVisible();
  await page.getByLabel(t.signIn.code, { exact: true }).fill(await readCode(email, since));
  await page.getByRole('button', { name: t.signIn.verify }).click();
  await afterSignIn(page, locale, options.stopAtWelcome ?? false);
}

/** A code from the next 30-second period, so no code is ever used twice. */
export async function freshCode(totp: TOTP): Promise<string> {
  const left = 30 - (Math.floor(Date.now() / 1000) % 30);
  await new Promise((resolve) => setTimeout(resolve, left * 1000 + 500));
  return totp.generate();
}

/** Trades need their settings (task 0.5). The first test to get here gives them values. */
export function openTrades() {
  // Five spec files call this at the same moment on different workers: the lock makes the
  // second one wait and find nothing missing (same pattern as openCasinoDemo).
  sql(`select pg_advisory_xact_lock(hashtext('e2e:open-trades'));
    insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
    select s.key,
      case s.value_type
        when 'decimal' then to_jsonb(least(coalesce(s.max_value, 1000), 1000)::text)
        when 'integer' then '"5"'::jsonb
        when 'duration' then '"PT15M"'::jsonb
      end,
      now(), 'End-to-end test values', gen_random_uuid()
    from public.settings s
    where s.key in (select private.missing_settings('trades'))
    on conflict do nothing`);
}

/**
 * The demo casino needs its settings (casino.md §4) and Crown Roll switched on. The first test
 * to get here gives the missing values; values that already exist are left as they are, and
 * nothing is ever switched off, because other tests share the database.
 */
export function openCasinoDemo() {
  // One psql call is one transaction: the lock makes a second worker wait for the first, then
  // find nothing missing, instead of adding a second version at the same moment.
  sql(`select pg_advisory_xact_lock(hashtext('e2e:open-casino-demo'));
    insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
    select s.key,
      case s.key
        when 'casino.demo_chips' then '"1000"'::jsonb
        when 'casino.demo_reset_period' then '"P7D"'
        when 'casino.max_bets_per_second' then '"5"'
        when 'casino.roll_max_win_chance_percent' then '"95"'
        when 'casino.limit_raise_wait' then '"P1D"'
        when 'casino.reality_check_interval' then '"PT1H"'
        when 'casino.session_gap' then '"PT30M"'
        when 'casino.min_age' then '"18"'
        when 'casino.break_periods' then '["P1D", "P7D", "P30D"]'
        when 'casino.exclusion_periods' then '["P180D", "P365D", "permanent"]'
        when 'casino.demo_blocked_countries' then '[]'
      end,
      now(), 'End-to-end test values', gen_random_uuid()
    from public.settings s
    where s.key in (select private.missing_settings('casino_demo'))
    on conflict do nothing`);
  sql(`update public.casino_games set enabled = true where key in ('roll', 'rise', 'wheel')`);
}
