import { randomBytes } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { freshCode, newEmail, signInWithEmail, sql, standInForGoogle } from './auth-support';
import { localized, locales, messages } from './support';
import { addAuthenticator, userId } from './trade-support';

// The general admin screens (admin powers, part 7). The platform's switches act on every test
// at once, so this one sets maintenance to off while it is off: the whole path, no effect. Each
// change moves the setting's version, so only one run (ar, desktop) changes it, and parallel
// runs never meet a stale version.
for (const locale of locales) {
  const a = messages[locale].admin;
  const reason = a.trades.reason;
  const appCode = a.trades.appCode;

  test.describe(`${locale}: admin platform`, () => {
    test.use({
      storageState: { cookies: [], origins: [] },
      locale: locale === 'ar' ? 'ar-SA' : 'en-US',
    });

    test('switches, held deposits and the audit log', async ({ page, context }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      test.setTimeout(300_000);

      await standInForGoogle(context);
      const email = newEmail('platform-admin');
      await signInWithEmail(page, locale, email);
      const owner = userId(email);
      sql(`insert into public.user_roles (user_id, role_key) values ('${owner}', 'owner')`);
      const totp = await addAuthenticator(page, locale);

      // A switch, through the settings' own history.
      await page.goto(localized(locale, '/admin/platform'));
      await expect(page.getByTestId('switch-maintenance')).toHaveText(a.platform.off);
      const changesSwitch = locale === 'ar' && testInfo.project.name === 'desktop-chromium';
      if (changesSwitch) {
        const form = page.getByTestId('platform-switch-form');
        await expect(form.getByRole('button', { name: a.platform.submit })).toBeEnabled();
        await form.getByLabel(a.platform.which).selectOption('maintenance');
        await form.getByLabel(a.platform.state).selectOption('off');
        await form.getByLabel(reason).fill('Checking the switch');
        await form.getByLabel(appCode, { exact: true }).fill(await freshCode(totp));
        await form.getByRole('button', { name: a.platform.submit }).click();
        await expect(page.getByText(a.platform.done)).toBeVisible({ timeout: 15_000 });
        await expect(page.getByTestId('switch-maintenance')).toHaveText(a.platform.off);
      }

      // A deposit held as below the minimum, released to its account.
      const address = `0x${randomBytes(20).toString('hex')}`;
      const payment = `e2e-held-${randomBytes(6).toString('hex')}`;
      sql(`insert into public.deposits (provider, provider_payment_id, address, user_id, currency,
          amount, fee, reported_amount, status, hold_reason, ledger_transaction_id)
        values ('self', '${payment}', '${address}', '${owner}', 'usdt_bep20', 4, 0, '4', 'held',
          'below_minimum', private.post_transaction('deposit_held', '${payment}', jsonb_build_array(
            jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', '4'),
            jsonb_build_object('account', private.ledger_account('pending_deposits'), 'amount', '-4'))))`);
      await page.goto(localized(locale, '/admin/deposits'));
      const held = page
        .getByTestId('held-deposits')
        .getByRole('listitem')
        .filter({ hasText: address });
      await expect(held).toContainText(a.deposits.reasons.below_minimum);
      await held.getByLabel(reason).fill('Small but real');
      await held.getByLabel(appCode, { exact: true }).fill(await freshCode(totp));
      await held.getByRole('button', { name: a.deposits.release }).click();
      // Released, it leaves the list (and its form with it).
      await expect(held).toHaveCount(0, { timeout: 15_000 });
      expect(
        sql(`select status from public.deposits where provider_payment_id = '${payment}'`),
      ).toBe('released');

      // Both are in the audit log, with who and why.
      await page.goto(localized(locale, '/admin/audit?action=deposit.release'));
      await expect(page.getByText('Small but real').first()).toBeVisible();
      if (changesSwitch) {
        await page.goto(localized(locale, '/admin/audit?action=setting.change'));
        await expect(page.getByText('Checking the switch').first()).toBeVisible();
      }
    });
  });
}
