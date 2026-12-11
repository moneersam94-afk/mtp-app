import { expect, test, type Locator } from '@playwright/test';

import { freshCode, newEmail, signInWithEmail, sql, standInForGoogle } from './auth-support';
import { localized, locales, messages } from './support';
import { addAuthenticator, exact, quote, userId } from './trade-support';

/** The six digits the email would carry: task 1.10 sends it, until then it waits in the outbox. */
function emailCode(user: string) {
  return sql(`select payload ->> 'code' from public.notification_outbox
    where user_id = ${quote(user)} and event = 'security.email_code' order by id desc limit 1`);
}

/** Waits for the action to finish: the expected change, or the form's own error (shown in full). */
async function settled(done: Locator, form: Locator) {
  const refused = form.getByRole('alert');
  await expect(done.or(refused)).toBeVisible({ timeout: 15_000 });
  expect(await refused.allInnerTexts()).toEqual([]);
}

for (const locale of locales) {
  const t = messages[locale].wallet.withdraw;

  test.describe(`${locale}: withdrawing`, () => {
    test.use({
      storageState: { cookies: [], origins: [] },
      locale: locale === 'ar' ? 'ar-SA' : 'en-US',
    });

    test('set an address, request a withdrawal, confirm it by email, cancel it', async ({
      page,
      context,
    }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      // Long: each step waits for a new authenticator code.
      test.setTimeout(240_000);
      await standInForGoogle(context);
      const email = newEmail('withdrawer');
      await signInWithEmail(page, locale, email);
      await expect(page).toHaveURL(new RegExp(`${localized(locale, '/demo/wallet')}$`));
      const me = userId(email);
      const balance = (account: string) =>
        sql(`select balance from public.ledger_accounts
          where id = private.ledger_account('${account}', '${me}')`);
      sql(`select private.post_transaction('deposit', 'e2e-withdraw-dep-${me}', jsonb_build_array(
        jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', '100'),
        jsonb_build_object('account', private.ledger_account('available', '${me}'), 'amount', '-100')))`);

      // Without two-factor sign-in the screen says what to do first.
      await page.goto(localized(locale, '/real/wallet/withdraw'));
      await expect(page.getByRole('heading', { level: 1, name: t.title })).toBeVisible();
      await expect(page.getByText(t.twoFactor)).toBeVisible();
      const totp = await addAuthenticator(page, locale);

      // The address: a typo in its checksum is caught before anything is sent.
      await page.goto(localized(locale, '/real/wallet/withdraw'));
      const addressSection = page.getByRole('region', { name: t.address.title });
      const field = addressSection.getByLabel(t.address.new, { exact: true });
      await expect(async () => {
        await field.fill('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD');
        await addressSection.getByRole('button', { name: t.address.submitFirst }).click();
        await expect(addressSection.getByText(t.address.checksum)).toBeVisible({ timeout: 3_000 });
      }).toPass({ timeout: 30_000 });

      const address = `0x${Date.now().toString(16)}${locale === 'ar' ? 'a' : 'e'}`.padEnd(42, '7');
      await field.fill(address);
      await addressSection.getByLabel(t.appCode, { exact: true }).fill(await freshCode(totp));
      await addressSection.getByRole('button', { name: t.address.submitFirst }).click();
      const request = addressSection.getByTestId('address-request');
      await settled(request.and(page.locator('[data-status="awaiting_email"]')), addressSection);
      await request.getByLabel(t.emailCode, { exact: true }).fill(emailCode(me));
      await request.getByRole('button', { name: t.confirmCode }).click();
      await settled(request.and(page.locator('[data-status="pending_review"]')), addressSection);

      // The admin's approval (its screen is task 1.8b), through the same database function.
      sql(`insert into public.user_roles (user_id, role_key) values ('${me}', 'owner')`);
      sql(`do $$ begin
        perform set_config('request.jwt.claims', json_build_object('sub', '${me}', 'role', 'authenticated',
          'aal', 'aal2', 'amr', json_build_array(json_build_object('method', 'totp',
          'timestamp', extract(epoch from now())::bigint)))::text, true);
        perform public.review_withdrawal_address(
          (select id from public.withdrawal_addresses where user_id = '${me}' and status = 'pending_review'),
          true, null, gen_random_uuid());
      end $$`);

      // Withdrawals need an approved identity (task 1.9); approved directly here.
      await page.reload();
      const requestSection = page.getByRole('region', { name: t.request.title });
      await expect(page.getByTestId('withdraw-address')).toHaveText(address);
      await expect(requestSection.getByText(t.request.blocked.kyc)).toBeVisible();
      sql(`insert into public.kyc_status (user_id, status) values ('${me}', 'approved')`);
      await page.reload();

      // The amount, then the fee and what arrives, from the database.
      await expect(async () => {
        await requestSection.getByLabel(t.request.amount, { exact: true }).fill('20');
        await requestSection.getByRole('button', { name: t.request.review }).click();
        await expect(requestSection.getByTestId('withdraw-preview')).toBeVisible({
          timeout: 3_000,
        });
      }).toPass({ timeout: 30_000 });
      await expect(requestSection.getByTestId('preview-fee')).toHaveText(exact('0.8'));
      await expect(requestSection.getByTestId('preview-net')).toHaveText(exact('19.2'));
      expect(balance('available')).toBe('100.000000');

      await requestSection.getByLabel(t.appCode, { exact: true }).fill(await freshCode(totp));
      await requestSection.getByRole('button', { name: t.request.submit }).click();
      await settled(requestSection.getByText(t.request.done), requestSection);
      expect(balance('available')).toBe('80.000000');
      expect(balance('pending_withdrawal')).toBe('20.000000');

      const mine = page.getByRole('region', { name: t.mine.title });
      const withdrawal = mine.getByTestId('withdrawal').first();
      await expect(withdrawal.getByTestId('withdrawal-status')).toHaveAttribute(
        'data-status',
        'awaiting_email',
      );
      await expect(withdrawal.getByTestId('withdrawal-net')).toHaveText(exact('19.2'));
      await withdrawal.getByLabel(t.emailCode, { exact: true }).fill(emailCode(me));
      await withdrawal.getByRole('button', { name: t.confirmCode }).click();
      await settled(
        withdrawal.getByTestId('withdrawal-status').and(page.locator('[data-status="pending"]')),
        mine,
      );
      await expect(withdrawal.getByTestId('withdrawal-status')).toHaveText(t.mine.status.pending);

      // Cancelled before the admin approves: the whole amount comes back.
      await withdrawal.getByRole('button', { name: t.mine.cancel, exact: true }).click();
      await settled(
        withdrawal.getByTestId('withdrawal-status').and(page.locator('[data-status="cancelled"]')),
        mine,
      );
      await expect(withdrawal.getByText(t.mine.ended.byYou)).toBeVisible();
      expect(balance('available')).toBe('100.000000');
      expect(balance('pending_withdrawal')).toBe('0.000000');

      // The wallet links here.
      await page.goto(localized(locale, '/real/wallet'));
      await expect(
        page.getByRole('link', { name: messages[locale].wallet.withdrawLink, exact: true }),
      ).toHaveAttribute('href', localized(locale, '/real/wallet/withdraw'));
    });
  });
}
