import { expect, test } from '@playwright/test';

import { newEmail, openCasinoDemo, signInWithEmail, standInForGoogle } from './auth-support';
import { attachLight, localized, locales, messages } from './support';

// Real money is off by default, so these only look at what a signed-in person sees then. Switching
// it on needs the owner's legal values and is covered by the database tests.
for (const locale of locales) {
  const t = messages[locale].casino;

  test.describe(`${locale}: the real-money casino, real money off`, () => {
    test.use({
      storageState: { cookies: [], origins: [] },
      locale: locale === 'ar' ? 'ar-SA' : 'en-US',
    });

    test('shows the coming-soon state, and the money limits', async ({
      page,
      context,
    }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      test.setTimeout(120_000);
      await standInForGoogle(context);
      await signInWithEmail(page, locale, newEmail('casino-real'));
      openCasinoDemo();

      await page.goto(localized(locale, '/real/casino'));
      await expect(page.getByTestId('coming-soon')).toBeVisible();
      await expect(
        page.getByRole('heading', { level: 1, name: messages[locale].screens.realCasino.title }),
      ).toBeVisible();
      await testInfo.attach('casino-real-coming-soon', {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
      await attachLight(
        page,
        (name, options) => testInfo.attach(name, options),
        'casino-real-coming-soon',
      );

      await page.goto(localized(locale, '/real/casino/limits'));
      await expect(
        page.getByRole('heading', { level: 1, name: t.safety.limits.title, exact: true }),
      ).toBeVisible();
      await expect(page.getByTestId('casino-real-badge')).toHaveText(t.real.badge);
      const money = page.getByTestId('money-limits');
      await expect(money).toBeVisible();
      await expect(money.getByRole('listitem')).toHaveCount(6);
      await testInfo.attach('casino-real-limits', {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
      await attachLight(
        page,
        (name, options) => testInfo.attach(name, options),
        'casino-real-limits',
      );
    });
  });
}
