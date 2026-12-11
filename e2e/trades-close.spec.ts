import { expect, test, type Locator } from '@playwright/test';

import {
  freshCode,
  newEmail,
  openTrades,
  signInWithEmail,
  sql,
  standInForGoogle,
} from './auth-support';
import { localized, locales, messages } from './support';
import { addAuthenticator, exact, seedParticipant, userId } from './trade-support';

/** An executed trade, written directly: creating and executing trades is admin-trades.spec.ts. */
function executedTrade(code: string, createdBy: string) {
  const id = sql(`insert into public.trades (instrument, code, entry_opens_at, entry_closes_at, cap,
      min_per_user, max_per_user, stop_loss_level, max_loss_percent, allow_auto, created_by)
    values ('XAU/USD', '${code}', now() - interval '1 hour', now() + interval '1 day', 1000,
      10, 500, 1950.5, 5, false, '${createdBy}')
    returning id`);
  return id;
}

function execute(tradeId: string) {
  sql(`update public.trades set status = 'executed', executed_at = now(), entry_closes_at = now()
    where id = ${tradeId}`);
}

/** A one-pixel PNG: enough for the bucket, which checks the type and the size. */
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/**
 * Enters a result and asks for the preview. Retried as a whole: right after a page load the
 * form may not be interactive yet, and a click then does nothing.
 */
async function preview(form: Locator, field: string, button: string, value: string) {
  await expect(async () => {
    await form.getByLabel(field, { exact: true }).fill(value);
    await form.getByRole('button', { name: button }).click();
    await expect(form.getByTestId('result-line').first()).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
}

/** Waits for the action to finish: the expected change, or the form's own error (shown in full). */
async function settled(done: Locator, form: Locator) {
  const refused = form.getByRole('alert');
  await expect(done.or(refused)).toBeVisible({ timeout: 15_000 });
  expect(await refused.allInnerTexts()).toEqual([]);
}

for (const locale of locales) {
  const t = messages[locale].admin.trades;
  const mine = messages[locale].trades.mine;

  test.describe(`${locale}: closing and correcting a trade`, () => {
    test.use({
      storageState: { cookies: [], origins: [] },
      locale: locale === 'ar' ? 'ar-SA' : 'en-US',
    });

    test('preview, close, correct, attach a proof; the participant sees the result', async ({
      page,
      context,
    }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      // Long: closing and correcting each wait for a new authenticator code.
      test.setTimeout(240_000);
      await standInForGoogle(context);
      const email = newEmail('closer');
      await signInWithEmail(page, locale, email);
      await expect(page).toHaveURL(new RegExp(`${localized(locale, '/demo/wallet')}$`));
      const me = userId(email);
      sql(`insert into public.user_roles (user_id, role_key) values ('${me}', 'owner')`);
      const totp = await addAuthenticator(page, locale);
      openTrades();

      // The admin is also the participant here, so one browser sees both sides.
      const code = `C${Date.now().toString(36).toUpperCase()}${locale.toUpperCase()}`.slice(0, 16);
      const tradeId = executedTrade(code, me);
      seedParticipant(tradeId, email);
      execute(tradeId);
      const balance = (account: string) =>
        sql(`select balance from public.ledger_accounts
          where id = private.ledger_account('${account}', '${me}')`);
      expect(balance('available')).toBe('0.000000');

      await page.goto(localized(locale, `/admin/trades/${tradeId}`));
      await expect(page.getByTestId('trade-phase')).toHaveText(t.phases.executed);
      const close = page.getByRole('region', { name: t.close.title });

      // A loss past the declared max-loss (5%) asks for a reason before anything moves.
      await preview(close, t.close.percent, t.result.preview, '-6');
      await expect(close.getByText(t.close.overLimit.replace('{percent}', '5.00'))).toBeVisible();
      await expect(close.getByTestId('line-returned')).toHaveText(exact('94'));

      // A profit of 2.5%: 2.5 profit, the 15% fee fixed at joining is 0.375, 102.125 back.
      await preview(close, t.close.percent, t.result.preview, '2.5');
      await expect(close.getByTestId('line-fee')).toHaveText(exact('0.375'));
      await expect(close.getByTestId('line-returned')).toHaveText(exact('102.125'));
      await expect(close.getByText(t.close.overLimit.replace('{percent}', '5.00'))).toBeHidden();
      expect(balance('available')).toBe('0.000000');

      await close.getByLabel(t.appCode, { exact: true }).fill(await freshCode(totp));
      await close.getByRole('button', { name: t.close.submit }).click();
      await settled(page.getByTestId('trade-phase').filter({ hasText: t.phases.closed }), close);
      await expect(page.getByTestId('trade-result-percent')).toHaveText('2.5000%');
      await expect(page.getByTestId('trade-no-proof')).toBeVisible();
      await expect(page.getByTestId('result-line').getByTestId('line-returned')).toHaveText(
        exact('102.125'),
      );
      expect(balance('available')).toBe('102.125000');
      expect(balance('in_trades')).toBe('0.000000');

      // The list marks a closed trade that still waits for its proof.
      await page.goto(localized(locale, '/admin/trades'));
      const row = page.getByRole('row').filter({ hasText: code });
      await expect(row.getByTestId('trade-awaiting-proof')).toHaveText(t.proof.missing);
      await page.goto(localized(locale, `/admin/trades/${tradeId}`));

      // A correction to 2%: the difference (0.425) is taken back as new transactions.
      const correct = page.getByRole('region', { name: t.correct.title });
      await preview(correct, t.correct.percent, t.result.preview, '2');
      await expect(correct.getByTestId('line-change')).toContainText(exact('0.425'));
      await correct.getByLabel(t.reason, { exact: true }).fill('Wrong close price entered');
      await correct.getByLabel(t.appCode, { exact: true }).fill(await freshCode(totp));
      await correct.getByRole('button', { name: t.correct.submit }).click();
      await settled(
        page.getByTestId('trade-result-percent').filter({ hasText: '2.0000%' }),
        correct,
      );
      expect(balance('available')).toBe('101.700000');
      expect(
        sql(`select count(*) from public.audit_log where action = 'trade.correct'
          and target_id = '${tradeId}' and reason = 'Wrong close price entered'`),
      ).toBe('1');

      // A proof, attached after the closing.
      const proof = page.getByRole('region', { name: t.proof.title });
      await proof.getByLabel(t.proof.file, { exact: true }).setInputFiles({
        name: 'statement.png',
        mimeType: 'image/png',
        buffer: PIXEL,
      });
      await proof.getByRole('button', { name: t.proof.submit }).click();
      await settled(page.getByTestId('trade-proof'), proof);
      await expect(page.getByTestId('trade-no-proof')).toBeHidden();
      expect(sql(`select count(*) from public.trade_proofs where trade_id = ${tradeId}`)).toBe('1');

      // The participant's own view: the latest result, the fee, and what came back.
      await page.goto(localized(locale, '/real/trades'));
      const trade = page.locator(`[data-testid="my-trade"][data-code="${code}"]`);
      await expect(trade.getByTestId('my-trade-fee')).toHaveText(exact('0.3'));
      await expect(trade.getByTestId('my-trade-returned')).toHaveText(exact('101.7'));
      await expect(trade.getByTestId('my-trade-corrected')).toHaveText(mine.corrected);
    });
  });
}
