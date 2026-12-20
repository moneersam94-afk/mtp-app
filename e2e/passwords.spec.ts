import { expect, test, type Page } from '@playwright/test';

import {
  apiSession,
  expectSendable,
  googleClientId,
  newEmail,
  openSignIn,
  passwordField,
  passWelcome,
  quote,
  readCode,
  signInWithEmail,
  sql,
  standInForGoogle,
  standInForTurnstile,
  TEST_PASSWORD,
} from './auth-support';
import { localized, locales, messages } from './support';
import { userId } from './trade-support';

/** Passwords for these tests: test values, each passing the app's rules. */
const NEW_PASSWORD = 'amber canyon whistle 77';
const RESET_PASSWORD = 'silver meadow compass 19';

/** A token shaped like Google's, carrying only the address the app compares. */
const googleToken = (email: string) =>
  [
    'e30',
    Buffer.from(JSON.stringify({ email, email_verified: true })).toString('base64url'),
    'stand-in',
  ].join('.');

const notices = (email: string, event: string) =>
  sql(`select count(*) from public.notification_outbox
    where user_id = '${userId(email)}' and event = ${quote(event)}`);

for (const locale of locales) {
  const t = messages[locale].auth;
  const home = localized(locale, '/demo/wallet');

  /** Fills the password form of the sign-in page and sends it. */
  async function tryPassword(page: Page, email: string, password: string) {
    await expectSendable(page, t.signIn.submit);
    await page.getByLabel(t.signIn.email).fill(email);
    await passwordField(page, t.password.label).fill(password);
    await page.getByRole('button', { name: t.signIn.submit, exact: true }).click();
  }

  test.describe(`${locale}: passwords`, () => {
    test.use({
      storageState: { cookies: [], origins: [] },
      locale: locale === 'ar' ? 'ar-SA' : 'en-US',
    });

    test('a wrong password is refused, and after five the email code is needed', async ({
      page,
    }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      test.setTimeout(120_000);
      const email = newEmail('wrong-password');
      await apiSession(email);

      await openSignIn(page, locale);
      for (let attempt = 1; attempt <= 4; attempt += 1) {
        await tryPassword(page, email, `wrong password number ${attempt}`);
        await expect(page.getByText(t.errors.wrongPassword)).toBeVisible();
      }
      // The fifth wrong password closes the password for 15 minutes.
      await tryPassword(page, email, 'wrong password number 5');
      await expect(page.getByText(t.errors.passwordLocked)).toBeVisible();
      await expect(page.getByRole('heading', { name: t.emailCode.title })).toBeVisible();

      // Even the right one is not tried now.
      await page.getByRole('button', { name: t.emailCode.back }).click();
      await tryPassword(page, email, TEST_PASSWORD);
      await expect(page.getByText(t.errors.passwordLocked)).toBeVisible();

      // The emailed code still lets the owner in.
      await expectSendable(page, t.signIn.sendCode);
      const since = new Date(Date.now() - 1000);
      await page.getByRole('button', { name: t.signIn.sendCode }).click();
      await expect(page.getByRole('heading', { name: t.codeTitles.email })).toBeVisible();
      await page.getByLabel(t.signIn.code, { exact: true }).fill(await readCode(email, since));
      await page.getByRole('button', { name: t.signIn.verify }).click();
      await page.waitForURL((url) => !url.pathname.endsWith('/sign-in'));
      await passWelcome(page, locale);
      await expect(page).toHaveURL(new RegExp(`${home}$`));
    });

    test('the emailed code does not create accounts', async ({ page }) => {
      const email = newEmail('no-account');
      await openSignIn(page, locale);
      await page.getByRole('button', { name: t.signIn.useCode }).click();
      await expectSendable(page, t.signIn.sendCode);
      await page.getByLabel(t.signIn.email).fill(email);
      await page.getByRole('button', { name: t.signIn.sendCode }).click();
      // The same screen as for a real account, so it tells nothing about who has one.
      await expect(page.getByRole('heading', { name: t.codeTitles.email })).toBeVisible();
      expect(sql(`select count(*) from auth.users where email = ${quote(email)}`)).toBe('0');
    });

    test('a forgotten password is reset with an emailed code', async ({ page }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      test.setTimeout(120_000);
      const email = newEmail('reset');
      await apiSession(email);

      await openSignIn(page, locale);
      await page.getByRole('button', { name: t.signIn.forgot }).click();
      await expect(page.getByRole('heading', { name: t.reset.title })).toBeVisible();
      await expectSendable(page, t.signIn.sendCode);
      await page.getByLabel(t.signIn.email).fill(email);
      const since = new Date(Date.now() - 1000);
      await page.getByRole('button', { name: t.signIn.sendCode }).click();
      await expect(page.getByRole('heading', { name: t.codeTitles.recovery })).toBeVisible();
      await page.getByLabel(t.signIn.code, { exact: true }).fill(await readCode(email, since));
      await page.getByRole('button', { name: t.signIn.verify }).click();

      await expect(page.getByRole('heading', { name: t.reset.newTitle })).toBeVisible();
      // The app's own rules come first.
      await passwordField(page, t.password.new).fill('short');
      await page.getByRole('button', { name: t.reset.save }).click();
      await expect(page.getByText(t.password.problems.short.replace('{min}', '12'))).toBeVisible();
      await passwordField(page, t.password.new).fill(RESET_PASSWORD);
      await page.getByRole('button', { name: t.reset.save }).click();
      await page.waitForURL((url) => !url.pathname.endsWith('/sign-in'));
      await passWelcome(page, locale);
      await expect(page).toHaveURL(new RegExp(`${home}$`));
      await expect.poll(() => notices(email, 'security.password_changed')).toBe('1');

      // The old password no longer works; the new one does.
      await page.context().clearCookies();
      await openSignIn(page, locale);
      await tryPassword(page, email, TEST_PASSWORD);
      await expect(page.getByText(t.errors.wrongPassword)).toBeVisible();
      await tryPassword(page, email, RESET_PASSWORD);
      await expect(page).toHaveURL(new RegExp(`${home}$`));
    });

    test('an email account made before passwords chooses one first', async ({ page }) => {
      test.setTimeout(90_000);
      const email = newEmail('gate');
      await apiSession(email);
      // As the accounts made with the email code alone, before task 1.9e.
      sql(`update auth.users set encrypted_password = '' where email = ${quote(email)}`);

      await openSignIn(page, locale);
      await page.getByRole('button', { name: t.signIn.useCode }).click();
      await expectSendable(page, t.signIn.sendCode);
      await page.getByLabel(t.signIn.email).fill(email);
      const since = new Date(Date.now() - 1000);
      await page.getByRole('button', { name: t.signIn.sendCode }).click();
      await page.getByLabel(t.signIn.code, { exact: true }).fill(await readCode(email, since));
      await page.getByRole('button', { name: t.signIn.verify }).click();

      await expect(page.getByRole('heading', { name: t.password.setTitle })).toBeVisible();
      // No other page opens before it.
      await page.goto(localized(locale, '/real/wallet'));
      await expect(page.getByRole('heading', { name: t.password.setTitle })).toBeVisible();
      await passwordField(page, t.password.new).fill(NEW_PASSWORD);
      await page.getByRole('button', { name: t.password.setSubmit }).click();
      // Then the username, then where the visitor was going.
      await expect(
        page.getByRole('heading', { name: messages[locale].profile.welcome.title }),
      ).toBeVisible();
      await passWelcome(page, locale);
      await expect(page).toHaveURL(new RegExp(`${localized(locale, '/real/wallet')}$`));
      await expect.poll(() => notices(email, 'security.password_set')).toBe('1');
    });

    test('a password change needs the current one and an emailed code', async ({
      page,
    }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      test.setTimeout(120_000);
      await standInForTurnstile(page);
      const email = newEmail('change');
      await signInWithEmail(page, locale, email);
      await page.goto(localized(locale, '/account/settings/security'));
      await expect(page.getByTestId('password-state')).toHaveText(t.password.isSet);

      await page.getByRole('button', { name: t.password.change }).click();
      await passwordField(page, t.password.current).fill('not the password at all');
      await passwordField(page, t.password.new).fill(NEW_PASSWORD);
      await page.getByRole('button', { name: t.password.continue, exact: true }).click();
      await expect(page.getByText(t.errors.wrongPassword)).toBeVisible();

      await passwordField(page, t.password.current).fill(TEST_PASSWORD);
      const since = new Date(Date.now() - 1000);
      await page.getByRole('button', { name: t.password.continue, exact: true }).click();
      await page.getByLabel(t.signIn.code, { exact: true }).fill('000000');
      await page.getByRole('button', { name: t.password.save }).click();
      await expect(page.getByText(t.errors.wrongCode)).toBeVisible();
      await page.getByLabel(t.signIn.code, { exact: true }).fill(await readCode(email, since));
      await page.getByRole('button', { name: t.password.save }).click();
      await expect(page.getByText(t.password.done.changed)).toBeVisible();
      await expect.poll(() => notices(email, 'security.password_changed')).toBe('1');

      // This device stays signed in, and the new password works from now on.
      await page.reload();
      await expect(page.getByTestId('password-state')).toBeVisible();
      await page.context().clearCookies();
      await openSignIn(page, locale);
      await tryPassword(page, email, NEW_PASSWORD);
      await expect(page).toHaveURL(new RegExp(`${home}$`));
    });

    test('Google is linked only with the same email, and unlinked while a password remains', async ({
      page,
      context,
    }) => {
      test.skip(!googleClientId, 'GOOGLE_CLIENT_ID is not set');
      test.setTimeout(90_000);
      const email = newEmail('google-link');
      await standInForGoogle(context, googleToken('someone-else@example.com'));
      await standInForTurnstile(page);
      await signInWithEmail(page, locale, email);
      await page.goto(localized(locale, '/account/settings/security'));
      await expect(page.getByTestId('google-state')).toHaveText(t.google.notLinked);

      // Another address is refused before anything is sent.
      let sent = false;
      await context.route('**/auth/v1/token?grant_type=id_token', async (route) => {
        sent = true;
        await route.abort();
      });
      await page.getByRole('button', { name: t.google.link }).click();
      await page.getByRole('button', { name: 'Google (stand-in)' }).click();
      await expect(page.getByText(t.google.errors.otherEmail)).toBeVisible();
      expect(sent).toBe(false);

      // The same address: Supabase Auth links it by itself. Google cannot be reached from a
      // test, so its answer is played here: the identity it would add, and a session of the
      // same account.
      await context.unroute('**/auth/v1/token?grant_type=id_token');
      // The stand-in hands over this token from now on (no reload: WebKit may keep the
      // script it already loaded).
      await page.evaluate((token) => {
        (window as unknown as { __googleCredential?: string }).__googleCredential = token;
      }, googleToken(email));
      const session = await apiSession(email);
      await context.route('**/auth/v1/token?grant_type=id_token', async (route) => {
        sql(`insert into auth.identities
            (provider_id, user_id, identity_data, provider, created_at, updated_at)
          values ('google-${userId(email)}', '${userId(email)}',
            jsonb_build_object('sub', 'google-${userId(email)}', 'email', ${quote(email)}),
            'google', now(), now())`);
        await route.fulfill({ json: session });
      });
      await page.getByRole('button', { name: 'Google (stand-in)' }).click();
      await expect(page.getByText(t.google.linked)).toBeVisible();
      await expect(page.getByTestId('google-state')).toHaveText(
        t.google.linkedTo.replace('{email}', email),
      );
      await expect.poll(() => notices(email, 'security.google_linked')).toBe('1');

      await page.getByRole('button', { name: t.google.unlink }).click();
      await expect(page.getByText(t.google.unlinked)).toBeVisible();
      await expect(page.getByTestId('google-state')).toHaveText(t.google.notLinked);
      await expect.poll(() => notices(email, 'security.google_unlinked')).toBe('1');
    });

    test('other devices are signed out from the security page', async ({ page }) => {
      test.setTimeout(90_000);
      await standInForTurnstile(page);
      const email = newEmail('devices');
      await signInWithEmail(page, locale, email);
      const other = await apiSession(email);
      await page.goto(localized(locale, '/account/settings/security'));
      const signOut = page.getByRole('button', { name: t.devices.signOutOthers });
      // On mobile WebKit, finish scrolling before the click so the touch goes to this button.
      await signOut.scrollIntoViewIfNeeded();
      await expect(signOut).toBeInViewport({ ratio: 1 });
      await signOut.click();
      await expect(page.getByText(t.devices.done)).toBeVisible({ timeout: 15_000 });
      // The other session can no longer be refreshed; this page still works.
      expect(
        sql(`select count(*) from auth.refresh_tokens
          where token = ${quote(other.refresh_token)} and not revoked`),
      ).toBe('0');
      await page.reload();
      await expect(page.getByTestId('password-state')).toBeVisible();
    });
  });
}
