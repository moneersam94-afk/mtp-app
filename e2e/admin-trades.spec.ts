import { expect, test, type Page } from '@playwright/test';
import { Secret, TOTP } from 'otpauth';

import { parseUsdt } from '../src/lib/money';
import { formatUsdt } from '../src/lib/money/format';
import {
  apiSession,
  freshCode,
  newEmail,
  signInWithEmail,
  sql,
  standInForGoogle,
} from './auth-support';
import { localized, locales, messages } from './support';

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
const exact = (amount: string) => formatUsdt(parseUsdt(amount)).text;
const userId = (email: string) => sql(`select id from auth.users where email = ${quote(email)}`);

/** A datetime-local value, in the browser's own time zone, some hours from now. */
function localInput(hoursFromNow: number): string {
  const date = new Date(Date.now() + hoursFromNow * 3_600_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Trades need their settings (task 0.5). The first test to get here gives them values. */
function openTrades() {
  sql(`insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
    select s.key,
      case s.value_type
        when 'decimal' then to_jsonb(least(coalesce(s.max_value, 1000), 1000)::text)
        when 'integer' then '"5"'::jsonb
        when 'duration' then '"PT15M"'::jsonb
      end,
      now(), 'End-to-end test values', gen_random_uuid()
    from public.settings s
    where s.key in (select private.missing_settings('trades'))`);
}

/** Someone who joined the trade with 100 USDT, written directly (joining itself is tested in trades-join.spec.ts). */
function seedParticipant(tradeId: string, email: string) {
  const user = userId(email);
  sql(`insert into public.ledger_transaction_types (key, description, category)
    values ('test_trade_join', 'End-to-end test: into a trade.', 'trade') on conflict do nothing`);
  sql(`select private.post_transaction('deposit', 'e2e-trade-dep-${user}', jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', '100'),
    jsonb_build_object('account', private.ledger_account('available', '${user}'), 'amount', '-100')))`);
  sql(`insert into public.trade_participations (trade_id, user_id, amount, join_transaction_id,
      source, join_request_id, level, fee_percent, counts_in_quota, quota_week)
    values (${tradeId}, '${user}', 100, private.post_transaction('test_trade_join', 'e2e-trade-join-${user}',
      jsonb_build_array(
        jsonb_build_object('account', private.ledger_account('available', '${user}'), 'amount', '100'),
        jsonb_build_object('account', private.ledger_account('in_trades', '${user}'), 'amount', '-100'))),
      'code', gen_random_uuid(), 'bronze', 15, true, private.quota_week())`);
  return user;
}

/** Turns on two-factor sign-in from the account settings, which raises the session to aal2. */
async function addAuthenticator(page: Page, locale: (typeof locales)[number]): Promise<TOTP> {
  const auth = messages[locale].auth;
  await page.goto(localized(locale, '/account/settings'));
  await page.getByRole('button', { name: auth.security.add }).click();
  const secret = (await page.getByTestId('totp-secret').textContent())!.trim();
  const totp = new TOTP({ secret: Secret.fromBase32(secret) });
  await page.getByLabel(auth.signIn.code, { exact: true }).fill(totp.generate());
  await page.getByRole('button', { name: auth.security.turnOn }).click();
  await expect(page.getByText(auth.security.added)).toBeVisible();
  return totp;
}

for (const locale of locales) {
  const t = messages[locale].admin;

  test.describe(`${locale}: admin trades`, () => {
    test.use({
      storageState: { cookies: [], origins: [] },
      locale: locale === 'ar' ? 'ar-SA' : 'en-US',
    });

    test('create, tighten, close entry, cancel and refund', async ({ page, context }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      // Long: the cancel waits for a new authenticator code.
      test.setTimeout(180_000);
      await standInForGoogle(context);
      const email = newEmail('admin');
      await signInWithEmail(page, locale, email);
      await expect(page).toHaveURL(new RegExp(`${localized(locale, '/demo')}$`));

      // Without the permission the admin area does not exist.
      const closed = await page.goto(localized(locale, '/admin/trades'));
      expect(closed?.status()).toBe(404);

      sql(`insert into public.user_roles (user_id, role_key) values ('${userId(email)}', 'owner')`);
      // A role alone is not enough: admin permissions need a two-factor session.
      expect((await page.goto(localized(locale, '/admin/trades')))?.status()).toBe(404);
      const totp = await addAuthenticator(page, locale);
      openTrades();

      // Create.
      await page.goto(localized(locale, '/admin/trades'));
      await expect(page.getByTestId('admin-badge')).toHaveText(t.badge);
      await page.getByRole('link', { name: t.trades.new }).click();
      const code = `E2E${Date.now().toString(36).toUpperCase()}`.slice(0, 16);
      await page.getByLabel(t.trades.form.code, { exact: true }).fill(code);
      await page.getByLabel(t.trades.form.closes, { exact: true }).fill(localInput(24));
      await page.getByLabel(t.trades.form.cap, { exact: true }).fill('1000');
      await page.getByLabel(t.trades.form.min, { exact: true }).fill('10');
      await page.getByLabel(t.trades.form.max, { exact: true }).fill('500.5');
      await page.getByLabel(t.trades.form.level, { exact: true }).fill('1950.5');
      await page.getByLabel(t.trades.form.loss, { exact: true }).fill('5');
      await page.getByRole('button', { name: t.trades.form.submit }).click();

      await expect(page).toHaveURL(new RegExp(`${localized(locale, '/admin/trades/')}\\d+$`));
      const tradeId = page.url().split('/').pop()!;
      await expect(page.getByTestId('trade-phase')).toHaveText(t.trades.phases.accepting);
      await expect(page.getByTestId('trade-cap')).toHaveText(exact('1000'));
      await expect(page.getByTestId('trade-stop-loss')).toHaveText('1950.5');
      expect(sql(`select code from public.trades where id = ${tradeId}`)).toBe(code);

      // Someone joins; afterwards the stop-loss only tightens.
      const participant = newEmail('participant');
      await apiSession(participant);
      const participantId = seedParticipant(tradeId, participant);
      await page.reload();

      const limits = page.getByRole('region', { name: t.trades.limits.title });
      await limits.getByLabel(t.trades.limits.loss, { exact: true }).fill('6');
      await limits.getByLabel(t.trades.reason, { exact: true }).fill('Wider stop');
      await limits.getByRole('button', { name: t.trades.limits.submit }).click();
      await expect(limits.getByText(t.errors.invalid)).toBeVisible();

      await limits.getByLabel(t.trades.limits.level, { exact: true }).fill('1960');
      await limits.getByLabel(t.trades.limits.loss, { exact: true }).fill('4');
      await limits.getByLabel(t.trades.reason, { exact: true }).fill('Tighter stop');
      await limits.getByRole('button', { name: t.trades.limits.submit }).click();
      await expect(limits.getByText(t.trades.limits.done)).toBeVisible();
      await expect(page.getByTestId('trade-stop-loss')).toHaveText('1960');
      expect(
        sql(`select count(*) from public.notification_outbox
          where event = 'trade.limits_changed' and user_id = '${participantId}'`),
      ).toBe('1');

      // Close entry.
      const closeEntry = page.getByRole('region', { name: t.trades.closeEntry.title });
      await closeEntry.getByLabel(t.trades.reason, { exact: true }).fill('Enough joined');
      await closeEntry.getByRole('button', { name: t.trades.closeEntry.submit }).click();
      await expect(page.getByTestId('trade-phase')).toHaveText(t.trades.phases.entry_closed);

      // Cancel, with a fresh code: the amount goes back in full.
      const cancel = page.getByRole('region', { name: t.trades.cancel.title });
      await cancel.getByLabel(t.trades.reason, { exact: true }).fill('Market closed early');
      await cancel.getByLabel(t.trades.appCode, { exact: true }).fill(await freshCode(totp));
      await cancel.getByRole('button', { name: t.trades.cancel.submit }).click();
      // Either the trade is cancelled, or the form says why not: a failure shows its words.
      const cancelled = page
        .getByTestId('trade-phase')
        .filter({ hasText: t.trades.phases.cancelled });
      const refused = cancel.getByRole('alert');
      await expect(cancelled.or(refused)).toBeVisible({ timeout: 15_000 });
      expect(await refused.allInnerTexts()).toEqual([]);
      await expect(page.getByTestId('trade-phase')).toHaveText(t.trades.phases.cancelled);

      const balance = (code: string) =>
        sql(`select balance from public.ledger_accounts
          where id = private.ledger_account('${code}', '${participantId}')`);
      expect(balance('available')).toBe('100.000000');
      expect(balance('in_trades')).toBe('0.000000');
      expect(
        sql(`select count(*) from public.audit_log where action = 'trade.cancel'
          and target_id = '${tradeId}' and reason = 'Market closed early'`),
      ).toBe('1');

      // The list shows it.
      await page.goto(localized(locale, '/admin/trades'));
      await expect(page.getByTestId('trade-link').filter({ hasText: code })).toBeVisible();
    });
  });
}
