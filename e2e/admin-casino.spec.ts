import { expect, test } from '@playwright/test';

import {
  freshCode,
  newEmail,
  openCasinoDemo,
  signInWithEmail,
  sql,
  standInForGoogle,
} from './auth-support';
import { attachLight, localized, locales, messages } from './support';
import { addAuthenticator, userId } from './trade-support';

// The wheel table below returns 95% (the approved house edge is 5%), wins 3 spins in 10.
const TABLE = '4.75, 0, 0, 0, 2.375, 0, 0, 0, 2.375, 0';

for (const locale of locales) {
  const t = messages[locale].admin;
  const c = t.casino;

  test.describe(`${locale}: admin casino`, () => {
    test.use({
      storageState: { cookies: [], origins: [] },
      locale: locale === 'ar' ? 'ar-SA' : 'en-US',
    });

    test('see the sections and add a wheel table', async ({ page, context }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      // WebKit cannot capture an image taller than 32767 px, and this page on a phone is taller.
      const fullPage = testInfo.project.name !== 'mobile-webkit';
      // Long: the add waits for a new authenticator code.
      test.setTimeout(180_000);
      await standInForGoogle(context);
      const email = newEmail('admin-casino');
      await signInWithEmail(page, locale, email);

      // Without the permission the admin area does not exist.
      expect((await page.goto(localized(locale, '/admin/casino')))?.status()).toBe(404);

      sql(`insert into public.user_roles (user_id, role_key) values ('${userId(email)}', 'owner')`);
      const totp = await addAuthenticator(page, locale);
      openCasinoDemo();

      await page.goto(localized(locale, '/admin/casino'));
      await expect(page.getByRole('heading', { level: 1, name: c.title })).toBeVisible();
      for (const title of [
        c.state.title,
        c.games.title,
        c.stats.title,
        c.wheel.title,
        c.settings.title,
        c.actions.title,
      ]) {
        await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
      }
      // Real money is off and what it still needs is listed.
      await expect(page.getByRole('heading', { name: c.real.title, exact: true })).toBeVisible();
      await expect(page.getByRole('region', { name: c.real.status.title })).toContainText(c.off);
      await expect(page.getByTestId('casino-real-missing')).toBeVisible();
      // No flags yet, but the card is there.
      await expect(
        page.getByRole('heading', { name: c.real.flags.title, exact: true }),
      ).toBeVisible();
      await expect(page.getByTestId('casino-real-stats-all').getByRole('row')).toHaveCount(4);
      // One row per game in each period.
      await expect(page.getByTestId('casino-stats-all').getByRole('row')).toHaveCount(4);
      await testInfo.attach('casino-admin', {
        body: await page.screenshot({ fullPage }),
        contentType: 'image/png',
      });
      await attachLight(
        page,
        (name, options) => testInfo.attach(name, options),
        'casino-admin',
        fullPage,
      );

      // The preview follows what is typed, with exact decimals.
      const wheel = page.getByRole('region', { name: c.wheel.title });
      const form = wheel.locator('form').filter({
        has: page.getByLabel(c.wheel.segmentsField, { exact: true }),
      });
      await form.getByLabel(c.wheel.segmentsField, { exact: true }).fill(TABLE);
      await expect(form.getByTestId('wheel-add-preview')).toContainText('95');
      await expect(form.getByTestId('wheel-add-preview')).toContainText('30');

      // Add it, with a reason and a fresh code.
      await form.getByLabel(t.trades.reason, { exact: true }).fill('End-to-end wheel table');
      await form.getByLabel(t.trades.appCode, { exact: true }).fill(await freshCode(totp));
      await form.getByRole('button', { name: c.wheel.add }).click();
      const added = form.getByText(c.wheel.added);
      const refused = form.getByRole('alert');
      await expect(added.or(refused)).toBeVisible({ timeout: 15_000 });
      expect(await refused.allInnerTexts()).toEqual([]);

      // It is in the list, on, and in the actions log.
      const listed = page
        .getByTestId('casino-wheel-table')
        .filter({ hasText: '×4.75, ×0, ×0, ×0, ×2.375, ×0, ×0, ×0, ×2.375, ×0' });
      await expect(listed.first()).toBeVisible();
      await expect(listed.first()).toContainText(c.wheel.usable);
      expect(
        sql(`select count(*) from public.casino_actions
          where action = 'wheel_add' and reason = 'End-to-end wheel table'`),
      ).not.toBe('0');
      await testInfo.attach('casino-admin-added', {
        body: await page.screenshot({ fullPage }),
        contentType: 'image/png',
      });
    });
  });
}
