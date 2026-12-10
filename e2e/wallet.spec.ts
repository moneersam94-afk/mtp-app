import { expect, test } from '@playwright/test';

import { formatUsdt } from '../src/lib/money/format';
import { addUsdt, parseUsdt, serializeUsdt } from '../src/lib/money';
import { newEmail, signInWithEmail, sql, standInForGoogle } from './auth-support';
import { localized, locales, messages } from './support';

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
const short = (amount: string) => formatUsdt(parseUsdt(amount), 'short').text;
const exact = (amount: string) => formatUsdt(parseUsdt(amount)).text;

/** Books movements for a user straight into the ledger, as the deposit core would. */
function seedLedger(email: string) {
  const user = sql(`select id from auth.users where email = ${quote(email)}`);
  const key = email.replace(/[^a-z0-9]/gi, '');
  const hash = `0x${'ab'.repeat(32)}`;
  sql(`select private.post_transaction('deposit', 'e2e-dep-${key}', jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', '1234.567891'),
    jsonb_build_object('account', private.ledger_account('available', '${user}'), 'amount', '-1234.567891')),
    null, 'deposit', 'self:${hash}:0')`);
  sql(`select private.post_transaction('deposit_held', 'e2e-held-${key}', jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', '9.99'),
    jsonb_build_object('account', private.ledger_account('pending_deposits'), 'amount', '-9.99')))`);
  sql(`select private.post_transaction('deposit_release', 'e2e-rel-${key}', jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('pending_deposits'), 'amount', '9.99'),
    jsonb_build_object('account', private.ledger_account('available', '${user}'), 'amount', '-9.99')),
    'Released in a test')`);
  sql(`select private.post_transaction('correction', 'e2e-cor-${key}', jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('available', '${user}'), 'amount', '0.5'),
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', '-0.5')),
    'Corrected in a test', null, null,
    (select id from public.ledger_transactions where idempotency_key = 'e2e-dep-${key}'))`);
  const balance = (code: string) =>
    sql(
      `select balance from public.ledger_accounts where id = private.ledger_account('${code}', '${user}')`,
    );
  return {
    hash,
    available: balance('available'),
    inTrades: balance('in_trades'),
    pendingWithdrawal: balance('pending_withdrawal'),
  };
}

for (const locale of locales) {
  const t = messages[locale].wallet;

  // Deposits stay closed until every setting they need has a value (task 0.5), which is the
  // case in CI: the wallet says so, and shows no address anyone could send money to.
  test(`${locale}: the wallet gives no deposit address while deposits are closed`, async ({
    page,
  }) => {
    await page.goto(localized(locale, '/real/wallet/deposit'));
    await expect(page.getByRole('heading', { level: 1, name: t.deposit.title })).toBeVisible();
    await expect(page.getByText(t.deposit.closed)).toBeVisible();
    await expect(page.getByTestId('deposit-address')).toHaveCount(0);
  });

  test.describe('a seeded account', () => {
    test.use({
      storageState: { cookies: [], origins: [] },
      locale: locale === 'ar' ? 'ar-SA' : 'en-US',
    });

    test(`${locale}: every number on the wallet equals the ledger`, async ({ page, context }) => {
      await standInForGoogle(context);
      const email = newEmail('wallet');
      await signInWithEmail(page, locale, email);
      await expect(page).toHaveURL(new RegExp(`${localized(locale, '/demo/wallet')}$`));
      const ledger = seedLedger(email);
      expect(ledger.available).toBe('1244.057891');

      await page.goto(localized(locale, '/real/wallet'));
      const total = serializeUsdt(
        addUsdt(
          addUsdt(parseUsdt(ledger.available), parseUsdt(ledger.inTrades)),
          parseUsdt(ledger.pendingWithdrawal),
        ),
      );
      await expect(page.getByTestId('wallet-total')).toContainText(short(total));
      await expect(page.getByTestId('wallet-available')).toHaveText(short(ledger.available));
      await expect(page.getByTestId('wallet-in_trades')).toHaveText(short(ledger.inTrades));
      await expect(page.getByTestId('wallet-pending_withdrawal')).toHaveText(
        short(ledger.pendingWithdrawal),
      );
      // Deposits: the deposit and the released one; the correction is not a deposit.
      await expect(page.getByTestId('stat-deposits')).toHaveText(short('1244.557891'));
      await expect(page.getByTestId('stat-withdrawals')).toHaveText('0.00');

      // The latest movements, newest first, every decimal kept.
      const amounts = page.getByTestId('history-amount');
      await expect(amounts).toHaveText([
        `−${exact('0.5')}`,
        `+${exact('9.99')}`,
        `+${exact('1234.567891')}`,
      ]);
      await expect(page.getByRole('link', { name: t.history.viewTransaction })).toHaveAttribute(
        'href',
        `https://bscscan.com/tx/${ledger.hash}`,
      );

      // The filter.
      await page.goto(localized(locale, '/real/wallet/history?category=correction'));
      await expect(page.getByTestId('history-amount')).toHaveText([`−${exact('0.5')}`]);

      // The CSV statement: the ledger's own text, to the last decimal.
      const csv = await page.request.get('/api/wallet/statement');
      expect(csv.status()).toBe(200);
      expect(csv.headers()['content-type']).toContain('text/csv');
      const text = await csv.text();
      for (const amount of ['"1234.567891"', '"9.990000"', '"-0.500000"', `"${ledger.hash}"`]) {
        expect(text).toContain(amount);
      }
      expect(text.trim().split('\r\n')).toHaveLength(4);

      // The printable statement.
      await page.goto(localized(locale, '/real/wallet/statement'));
      await expect(page.getByTestId('statement-amount')).toHaveText([
        `−${exact('0.5')}`,
        `+${exact('9.99')}`,
        `+${exact('1234.567891')}`,
      ]);
      await expect(page.getByRole('button', { name: t.statement.printNow })).toBeVisible();
    });
  });
}

test('the CSV statement needs an account', async ({ browser }) => {
  const visitor = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const response = await visitor.request.get('/api/wallet/statement');
  expect(response.status()).toBe(401);
  await visitor.close();
});
