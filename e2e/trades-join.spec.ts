import { expect, test } from '@playwright/test';

import { parseUsdt } from '../src/lib/money';
import { formatUsdt } from '../src/lib/money/format';
import { newEmail, openTrades, signInWithEmail, sql, standInForGoogle } from './auth-support';
import { localized, locales, messages } from './support';

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
const exact = (amount: string) => formatUsdt(parseUsdt(amount)).text;
const userId = (email: string) => sql(`select id from auth.users where email = ${quote(email)}`);

/** An open trade, written directly: creating trades is the admin's test (admin-trades.spec.ts). */
function openTrade(code: string, createdBy: string) {
  return sql(`insert into public.trades (instrument, code, entry_opens_at, entry_closes_at, cap,
      min_per_user, max_per_user, stop_loss_level, max_loss_percent, allow_auto, created_by)
    values ('XAU/USD', '${code}', now() - interval '1 minute', now() + interval '1 day', 1000,
      10, 500, 1950.5, 5, true, '${createdBy}')
    returning id`);
}

function fund(user: string, amount: string) {
  sql(`select private.post_transaction('deposit', 'e2e-join-dep-${user}', jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', '${amount}'),
    jsonb_build_object('account', private.ledger_account('available', '${user}'), 'amount', '-${amount}')))`);
}

for (const locale of locales) {
  const t = messages[locale].trades;

  test.describe(`${locale}: joining trades`, () => {
    test.use({
      storageState: { cookies: [], origins: [] },
      locale: locale === 'ar' ? 'ar-SA' : 'en-US',
    });

    test('join by code, see the trade, set up auto-participation', async ({
      page,
      context,
    }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      test.setTimeout(120_000);
      await standInForGoogle(context);
      const email = newEmail('joiner');
      await signInWithEmail(page, locale, email);
      await expect(page).toHaveURL(new RegExp(`${localized(locale, '/demo/wallet')}$`));

      openTrades();
      const me = userId(email);
      fund(me, '100');
      const code = `J${Date.now().toString(36).toUpperCase()}${locale.toUpperCase()}`.slice(0, 16);
      const tradeId = openTrade(code, me);

      await page.goto(localized(locale, '/real/trades'));
      await expect(page.getByTestId('limits-level')).toHaveText(t.limits.levels.bronze);
      await expect(page.getByTestId('limits-left')).toHaveText('5/5');
      const myCard = page.locator(`[data-testid="trade-card"][data-code="${code}"]`);
      await expect(myCard).toBeVisible();
      await expect(myCard.getByTestId('card-stop-loss')).toHaveText('1950.5');
      await expect(myCard.getByTestId('card-max-loss')).toHaveText(
        t.card.maxLossValue.replace('{percent}', '5.00'),
      );
      await expect(myCard.getByTestId('card-allowed')).toHaveText(exact('100'));

      // A wrong code finds nothing.
      const codeField = page.getByLabel(t.code.label, { exact: true });
      await codeField.fill('NOSUCHCODE');
      await page.getByRole('button', { name: t.code.submit }).click();
      await expect(page.getByText(t.code.notFound)).toBeVisible();

      // The right code, typed small, opens the trade to join.
      await codeField.fill(code.toLowerCase());
      await page.getByRole('button', { name: t.code.submit }).click();
      const sheet = page.getByRole('dialog', {
        name: t.join.title.replace('{instrument}', 'XAU/USD'),
      });
      await expect(sheet).toBeVisible();
      await sheet.getByLabel(t.join.amount, { exact: true }).fill('40');
      await expect(sheet.getByTestId('join-loss')).toHaveText(
        t.join.lossEstimate.replace('{amount}', '2.000000'),
      );
      // The stop-loss must be acknowledged first.
      await sheet.getByRole('button', { name: t.join.submit }).click();
      await expect(sheet.getByText(t.join.confirmError)).toBeVisible();
      await sheet.getByLabel(t.join.confirm).check();
      await sheet.getByRole('button', { name: t.join.submit }).click();

      await expect(sheet).toBeHidden();
      await expect(page.getByText(t.join.done)).toBeVisible();
      await expect(myCard.getByTestId('card-joined')).toHaveText(exact('40'));
      await expect(page.getByTestId('limits-left')).toHaveText('4/5');
      const mine = page.locator(`[data-testid="my-trade"][data-code="${code}"]`);
      await expect(mine.getByTestId('my-trade-amount')).toHaveText(exact('40'));

      expect(
        sql(`select source || ' ' || level || ' ' || fee_percent || ' ' || amount
          from public.trade_participations where trade_id = ${tradeId} and user_id = '${me}'`),
      ).toBe('code bronze 15.00 40.000000');
      const balance = (account: string) =>
        sql(`select balance from public.ledger_accounts
          where id = private.ledger_account('${account}', '${me}')`);
      expect(balance('available')).toBe('60.000000');
      expect(balance('in_trades')).toBe('40.000000');

      // Auto-participation: on, 10% of the available balance, gold only.
      const auto = page.getByRole('region', { name: t.auto.title });
      await auto.getByRole('button', { name: t.auto.title }).click();
      await auto.getByLabel(t.auto.enabled).check();
      await auto.getByLabel(t.auto.percent, { exact: true }).fill('10');
      await auto.getByLabel(t.auto.some).check();
      await auto.getByLabel('XAU/USD', { exact: true }).check();
      await auto.getByRole('button', { name: t.auto.save }).click();
      await expect(auto.getByText(t.auto.saved)).toBeVisible();
      expect(
        sql(`select enabled || ' ' || percent || ' ' || array_to_string(instruments, ',')
          from public.auto_participation where user_id = '${me}'`),
      ).toBe('true 10.00 XAU/USD');
    });
  });
}
