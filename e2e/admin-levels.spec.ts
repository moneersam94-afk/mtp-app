import { expect, test } from '@playwright/test';

import { newEmail, openTrades, signInWithEmail, sql, standInForGoogle } from './auth-support';
import { localized, locales, messages } from './support';
import { addAuthenticator, userId } from './trade-support';

for (const locale of locales) {
  const l = messages[locale].admin.levels;

  test.describe(`${locale}: levels, ranks and referral`, () => {
    test.use({
      storageState: { cookies: [], origins: [] },
      locale: locale === 'ar' ? 'ar-SA' : 'en-US',
    });

    test('the settings page and a subscriber level group', async ({ page, context }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      test.setTimeout(180_000);
      openTrades();

      await standInForGoogle(context);
      const email = newEmail('levels-admin');
      await signInWithEmail(page, locale, email);
      // Without the role the screen does not exist.
      expect((await page.goto(localized(locale, '/admin/levels')))?.status()).toBe(404);
      sql(`insert into public.user_roles (user_id, role_key) values ('${userId(email)}', 'owner')`);
      await addAuthenticator(page, locale);

      await page.goto(localized(locale, '/admin/levels'));
      await expect(page.getByRole('heading', { level: 1, name: l.title })).toBeVisible();
      await expect(page.getByTestId('levels-form')).toBeVisible();
      await expect(page.getByTestId('ranks-form')).toBeVisible();
      await expect(page.getByTestId('referral-form')).toBeVisible();
      // Bronze starts at zero and cannot change.
      await expect(page.getByTestId('fixed-levels.bronze.min_capital')).toBeVisible();
      await expect(page.getByRole('link', { name: l.rewards.filter.released })).toBeVisible();

      // The owner's own profile shows the level group and its actions.
      await page.goto(localized(locale, `/admin/subscribers/${userId(email)}`));
      await expect(
        page.getByRole('heading', { name: l.standing.title, exact: true }),
      ).toBeVisible();
      await expect(page.getByTestId('standing-level')).toHaveText(l.levelNames.bronze);
      await expect(page.getByTestId('level-pin-form')).toBeVisible();
      await expect(page.getByTestId('rank-pin-form')).toBeVisible();
      await expect(page.getByTestId('suspend-rewards-form')).toBeVisible();
    });
  });
}
