import { expect, test } from '@playwright/test';
import { Secret, TOTP } from 'otpauth';

import { apiSession, freshCode, newEmail, signInWithEmail, sql } from './auth-support';
import { localized, locales, messages } from './support';
import { userId } from './trade-support';

for (const locale of locales) {
  const t = messages[locale].auth;
  test.describe(`${locale}: passkeys`, () => {
    test.use({
      storageState: { cookies: [], origins: [] },
      locale: locale === 'ar' ? 'ar-SA' : 'en-US',
    });
    test('register, rename, sign in with a passkey, retain TOTP, and revoke', async ({
      page,
      context,
    }, info) => {
      test.skip(
        info.project.name !== 'desktop-chromium',
        'Chromium CDP supplies a real virtual WebAuthn authenticator',
      );
      test.setTimeout(150_000);
      const cdp = await context.newCDPSession(page);
      await cdp.send('WebAuthn.enable');
      const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
        options: {
          protocol: 'ctap2',
          transport: 'internal',
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true,
        },
      });
      const email = newEmail('passkey');
      await apiSession(email);
      const notice = (event: string) =>
        sql(
          `select count(*) from public.notification_outbox where user_id='${userId(email)}' and event='security.passkey_${event}'`,
        );
      const security = localized(locale, '/account/settings/security');
      const home = localized(locale, '/demo/wallet');
      await signInWithEmail(page, locale, email);
      await page.goto(security);
      const settings = page.locator('#passkeys');
      await expect(settings.getByText(t.passkeys.empty)).toBeVisible();
      await settings.getByRole('button', { name: t.passkeys.register }).click();
      await expect(settings.getByText(t.passkeys.registered, { exact: true })).toBeVisible();
      expect(notice('registered')).toBe('1');

      const name = locale === 'ar' ? 'جهاز الاختبار' : 'Test device';
      await settings.getByRole('button', { name: t.passkeys.rename }).click();
      await settings.getByLabel(t.passkeys.name).fill(name);
      await settings.getByRole('button', { name: t.passkeys.save }).click();
      await expect(settings.getByText(name, { exact: true })).toBeVisible();
      expect(notice('renamed')).toBe('1');

      await page.getByRole('button', { name: t.security.add }).click();
      const secret = (await page.getByTestId('totp-secret').textContent())!.trim();
      const totp = new TOTP({ secret: Secret.fromBase32(secret) });
      await page.getByLabel(t.signIn.code, { exact: true }).fill(totp.generate());
      await page.getByRole('button', { name: t.security.turnOn }).click();
      await expect(page.getByText(t.security.added)).toBeVisible();

      await page.goto(localized(locale, '/account/settings'));
      await page.getByRole('button', { name: t.signOut, exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: t.signIn.title })).toBeVisible();
      await expect(page.getByRole('button', { name: t.passkeys.signIn })).not.toHaveAttribute(
        'aria-disabled',
        'true',
      );
      await page.getByRole('button', { name: t.passkeys.signIn }).click();
      await expect(page.getByRole('heading', { name: t.signIn.secondFactorTitle })).toBeVisible();
      await page.goto(security);
      await expect(page.getByRole('heading', { name: t.signIn.secondFactorTitle })).toBeVisible();
      await page.getByLabel(t.signIn.code, { exact: true }).fill(await freshCode(totp));
      await page.getByRole('button', { name: t.signIn.verify }).click();
      await expect(page).toHaveURL(new RegExp(`${security}$`));
      await expect(settings.getByText(name, { exact: true })).toBeVisible();
      await settings.getByRole('button', { name: t.passkeys.delete, exact: true }).click();
      await settings.getByRole('button', { name: t.passkeys.deleteConfirm }).click();
      await expect(settings.getByText(t.passkeys.empty)).toBeVisible();
      expect(notice('deleted')).toBe('1');

      // The authenticator still has the private key, but Supabase has revoked it.
      await page.goto(localized(locale, '/account/settings'));
      await page.getByRole('button', { name: t.signOut, exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: t.signIn.title })).toBeVisible();
      await expect(page.getByRole('button', { name: t.passkeys.signIn })).not.toHaveAttribute(
        'aria-disabled',
        'true',
      );
      await page.getByRole('button', { name: t.passkeys.signIn }).click();
      await expect(page.getByText(t.errors.passkey, { exact: true })).toBeVisible();
      await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId });
      await signInWithEmail(page, locale, email);
      await expect(page.getByRole('heading', { name: t.signIn.secondFactorTitle })).toBeVisible();
      await page.getByLabel(t.signIn.code, { exact: true }).fill(await freshCode(totp));
      await page.getByRole('button', { name: t.signIn.verify }).click();
      await expect(page).toHaveURL(new RegExp(`${home}$`));
    });
  });
}
