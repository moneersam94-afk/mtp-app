import { expect, test } from '@playwright/test';

import { openCasinoDemo } from './auth-support';
import {
  allPages,
  horizontalOverflow,
  locales,
  localized,
  messages,
  watchProblems,
} from './support';

// Every screen, in both languages, on every project (desktop and mobile).
// The casino's own screens need its settings; on a shared machine another test may not have
// given them yet. The values only fill gaps and never switch anything off.
test.beforeAll(() => openCasinoDemo());

for (const locale of locales) {
  test.describe(locale, () => {
    test.use({ locale: locale === 'ar' ? 'ar-SA' : 'en-US' });

    for (const { path, title, heading = title } of allPages(locale)) {
      test(`${path} renders with the right language and direction`, async ({ page, baseURL }) => {
        const problems = watchProblems(page, baseURL!);
        const response = await page.goto(path);

        expect(response?.status()).toBe(200);
        expect(new URL(page.url()).pathname).toBe(path);
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
        await expect(
          page.getByRole('heading', { level: 1, name: heading, exact: true }),
        ).toBeVisible();
        await expect(page).toHaveTitle(`${title} | ${messages[locale].app.name}`);
        // Only the demo says so on every screen; a fresh visitor's shared screens are demo.
        const badge = page.getByTestId('space-badge');
        if (path.startsWith(localized(locale, '/real/'))) await expect(badge).toHaveCount(0);
        else await expect(badge).toBeVisible();
        expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
        expect(problems).toEqual([]);
      });
    }

    test('an unknown page is a translated 404', async ({ page }) => {
      const prefix = locale === 'ar' ? '' : '/en';
      for (const path of ['/nothing-here', '/demo/nothing-here', '/real/a/b/c']) {
        const response = await page.goto(prefix + path);
        expect(response?.status(), path).toBe(404);
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        await expect(
          page.getByRole('heading', { level: 1, name: messages[locale].notFound.title }),
        ).toBeVisible();
      }
    });
  });
}
