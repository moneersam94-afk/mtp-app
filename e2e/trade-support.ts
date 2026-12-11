// What the trade tests share: amounts as the app shows them, test users and their money.
import { expect, type Page } from '@playwright/test';
import { Secret, TOTP } from 'otpauth';

import { parseUsdt } from '../src/lib/money';
import { formatUsdt } from '../src/lib/money/format';
import { sql } from './auth-support';
import { localized, type locales, messages } from './support';

export const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
export const exact = (amount: string) => formatUsdt(parseUsdt(amount)).text;
export const userId = (email: string) =>
  sql(`select id from auth.users where email = ${quote(email)}`);

/** A datetime-local value, in the browser's own time zone, some hours from now. */
export function localInput(hoursFromNow: number): string {
  const date = new Date(Date.now() + hoursFromNow * 3_600_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Someone who joined the trade with 100 USDT, written directly (joining itself is tested in trades-join.spec.ts). */
export function seedParticipant(tradeId: string, email: string) {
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
export async function addAuthenticator(
  page: Page,
  locale: (typeof locales)[number],
): Promise<TOTP> {
  const auth = messages[locale].auth;
  await page.goto(localized(locale, '/account/settings/security'));
  await page.getByRole('button', { name: auth.security.add }).click();
  const secret = (await page.getByTestId('totp-secret').textContent())!.trim();
  const totp = new TOTP({ secret: Secret.fromBase32(secret) });
  // A code typed in the last seconds of its 30-second period can expire on the way to the
  // server; then the form stays, and the next try uses a code with time left.
  await expect(async () => {
    const left = 30 - (Math.floor(Date.now() / 1000) % 30);
    if (left < 5) await page.waitForTimeout(left * 1000 + 500);
    await page.getByLabel(auth.signIn.code, { exact: true }).fill(totp.generate());
    await page.getByRole('button', { name: auth.security.turnOn }).click();
    await expect(page.getByText(auth.security.added)).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 45_000 });
  return totp;
}
