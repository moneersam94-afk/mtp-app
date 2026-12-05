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

/** Every test account has its own address, so tests never wait for each other's codes. */
export function newEmail(label: string): string {
  return `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
}

type MailpitMessage = { ID: string; Created: string };

/** The six-digit code of the newest email sent to this address after `since`. */
export async function readCode(email: string, since: Date): Promise<string> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const search = await fetch(
      `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`,
    );
    const { messages: found } = (await search.json()) as { messages: MailpitMessage[] };
    const latest = found.find((message) => new Date(message.Created) >= since);
    if (latest) {
      const message = (await (await fetch(`${MAILPIT}/api/v1/message/${latest.ID}`)).json()) as {
        Text: string;
      };
      const code = /\b(\d{6})\b/.exec(message.Text)?.[1];
      if (code) return code;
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

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;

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

/** Creates or signs in an account without a browser, as the API would. */
export async function apiSession(email: string): Promise<Session> {
  const supabase = createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const since = new Date(Date.now() - 1000);
  const { error } = await supabase.auth.signInWithOtp({ email });
  if (error) throw error;
  const { data, error: verifyError } = await supabase.auth.verifyOtp({
    email,
    token: await readCode(email, since),
    type: 'email',
  });
  if (verifyError || !data.session) throw verifyError ?? new Error('No session');
  return data.session;
}

/** A client acting with the browser's own session, read from its cookies. */
export async function clientOfPage(context: BrowserContext) {
  const parts = (await context.cookies())
    .filter((cookie) => /^sb-.+-auth-token(\.\d+)?$/.test(cookie.name))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
    .map((cookie) => cookie.value)
    .join('');
  const session = JSON.parse(
    Buffer.from(parts.replace(/^base64-/, ''), 'base64url').toString('utf8'),
  ) as Session;
  return createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${session.access_token}` } },
  });
}

/**
 * Google's script, replaced in every test: the tests never reach Google. The stand-in
 * renders a button that hands the page a fake credential, and keeps the options the page
 * passed, so a test can check the nonce.
 */
export async function standInForGoogle(context: BrowserContext) {
  await context.route('https://accounts.google.com/**', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `window.google = { accounts: { id: {
        initialize(options) { window.__googleOptions = options; },
        renderButton(parent) {
          const button = document.createElement('button');
          button.type = 'button';
          button.textContent = 'Google (stand-in)';
          button.onclick = () => window.__googleOptions.callback({ credential: 'stand-in-credential' });
          parent.replaceChildren(button);
        },
      } } };`,
    }),
  );
}

const auth = (locale: Locale) => messages[locale].auth;

/** Opens the sign-in page and waits until its form works (the send button submits). */
export async function openSignIn(page: Page, locale: Locale, from?: string) {
  await page.goto(from ?? localized(locale, '/sign-in'));
  await expect(page.getByRole('button', { name: auth(locale).signIn.sendCode })).toHaveAttribute(
    'type',
    'submit',
  );
}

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
  await page.getByLabel(t.username.label).fill(username);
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
    .waitForURL((url) => !url.pathname.endsWith('/sign-in'))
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

/** Signs in on the sign-in page with an email code, as a person would. */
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
  await openSignIn(page, locale, options.from);
  await page.getByLabel(auth(locale).signIn.email).fill(email);
  const referral = page.getByLabel(auth(locale).signIn.referralCode);
  if (options.expectedReferralCode !== undefined) {
    await expect(referral).toHaveValue(options.expectedReferralCode);
  }
  if (options.referralCode !== undefined) await referral.fill(options.referralCode);
  const since = new Date(Date.now() - 1000);
  await page.getByRole('button', { name: auth(locale).signIn.sendCode }).click();
  await expect(page.getByRole('heading', { name: auth(locale).signIn.codeTitle })).toBeVisible();
  await page
    .getByLabel(auth(locale).signIn.code, { exact: true })
    .fill(await readCode(email, since));
  await page.getByRole('button', { name: auth(locale).signIn.verify }).click();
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
  sql(`insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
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
