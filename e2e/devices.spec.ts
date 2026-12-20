import { expect, test } from '@playwright/test';

import { newEmail, profileOf, signInWithEmail, sql, standInForGoogle } from './auth-support';
import { localized, locales, messages } from './support';
import { addAuthenticator, userId } from './trade-support';

// Task 1.9d: two accounts on one browser, the second invited by the first. The server
// records both, signed; the admin sees the flags and marks one reviewed. Nothing is blocked.
for (const locale of locales) {
  const s = messages[locale].admin.subscribers;

  test.describe(`${locale}: shared devices`, () => {
    test.use({
      storageState: { cookies: [], origins: [] },
      locale: locale === 'ar' ? 'ar-SA' : 'en-US',
    });

    test('recorded by the server, flagged for the admin, reviewed', async ({
      page,
      context,
      browser,
    }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      test.setTimeout(180_000);

      // The first account, on a new browser: it gets a device id it cannot read.
      await standInForGoogle(context);
      await page.route('http://localhost:3100/**', async (route) => {
        await route.continue({
          headers: {
            ...route.request().headers(),
            'x-real-ip': '192.0.2.7',
            'x-vercel-ip-country': 'GB',
            'cf-connecting-ip': '198.51.100.7',
            'cf-ipcountry': 'US',
            'x-k4t-edge-address': '203.0.113.7',
            'x-k4t-edge-country': 'JO',
            'x-k4t-edge-proof': 'ab'.repeat(32),
          },
        });
      });
      const first = newEmail('device-first');
      await signInWithEmail(page, locale, first);
      const device = (await context.cookies()).find((cookie) => cookie.name === 'mtp-device');
      expect(device?.httpOnly).toBe(true);
      expect(device?.value).toMatch(/^[0-9a-f-]{36}$/);
      await expect
        .poll(() =>
          sql(`select count(*) from public.device_sightings where user_id = '${userId(first)}'`),
        )
        .toBe('1');
      expect(
        sql(`select count(*) from public.device_sightings where user_id = '${userId(first)}'
          and ip is null and country is null`),
      ).toBe('1');
      await page.unroute('http://localhost:3100/**');
      // The page wrote the browser's fingerprint; opening more pages records nothing more today.
      await expect
        .poll(async () => (await context.cookies()).some((cookie) => cookie.name === 'mtp-fp'))
        .toBe(true);
      await page.goto(localized(locale, '/real/trades'));
      await page.goto(localized(locale, '/account/settings'));
      expect(
        sql(`select count(*) from public.device_sightings where user_id = '${userId(first)}'`),
      ).toBe('1');

      // The second account signs up on the same browser, through the first one's link.
      await context.clearCookies({ name: /^(?!mtp-device$|mtp-fp$).*/ });
      const second = newEmail('device-second');
      await signInWithEmail(page, locale, second, { referralCode: profileOf(first).code });
      await expect
        .poll(() =>
          sql(`select count(*) from public.device_sightings s
            join public.device_sightings o on o.device_id = s.device_id
            where s.user_id = '${userId(second)}' and o.user_id = '${userId(first)}'`),
        )
        .toBe('1');
      // Flags never block: the second account works as usual.
      await page.goto(localized(locale, '/real/trades'));
      await expect(page.getByTestId('suspended-until')).toHaveCount(0);

      // The admin, in another browser.
      const adminContext = await browser.newContext({
        storageState: { cookies: [], origins: [] },
        locale: locale === 'ar' ? 'ar-SA' : 'en-US',
      });
      await standInForGoogle(adminContext);
      const admin = await adminContext.newPage();
      const adminEmail = newEmail('devices-admin');
      await signInWithEmail(admin, locale, adminEmail);
      sql(
        `insert into public.user_roles (user_id, role_key) values ('${userId(adminEmail)}', 'owner')`,
      );
      await addAuthenticator(admin, locale);

      await admin.goto(localized(locale, `/admin/subscribers/${userId(second)}`));
      const flags = admin.getByTestId('device-flags');
      await expect(
        flags.locator('[data-testid="device-flag"][data-kind="shared_device"]'),
      ).toBeVisible();
      await expect(
        flags.locator('[data-testid="device-flag"][data-kind="referral_same_device"]'),
      ).toBeVisible();
      await expect(
        admin
          .getByTestId('device-list')
          .getByTestId('device')
          .locator(`a[href$="/admin/subscribers/${userId(first)}"]`),
      ).toBeVisible();

      const review = admin.locator('[data-testid="review-flag-form"][data-kind="shared_device"]');
      await review.getByLabel(s.devices.reviewReason).fill('Same household, checked by phone');
      await review.getByRole('button', { name: s.devices.review }).click();
      await expect(
        flags
          .locator('[data-testid="device-flag"][data-kind="shared_device"]')
          .getByTestId('device-flag-review'),
      ).toContainText('Same household, checked by phone', { timeout: 15_000 });
      expect(
        sql(`select count(*) from public.audit_log
          where action = 'subscriber.review_device_flag' and target_id = '${userId(second)}'`),
      ).toBe('1');
      await adminContext.close();
    });
  });
}
