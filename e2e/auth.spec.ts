import { createHash } from 'node:crypto';

import { expect, test, type Page } from '@playwright/test';
import { Secret, TOTP } from 'otpauth';

import {
  apiSession,
  clientOfPage,
  googleClientId,
  newEmail,
  openSignIn,
  profileOf,
  signInWithEmail,
  standInForGoogle,
} from './auth-support';
import { localized, locales, messages, watchProblems } from './support';

const visitor = { storageState: { cookies: [], origins: [] } };
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A code from the next 30-second period, so no code is ever used twice. */
async function freshCode(totp: TOTP): Promise<string> {
  const left = 30 - (Math.floor(Date.now() / 1000) % 30);
  await wait(left * 1000 + 500);
  return totp.generate();
}

async function inviter(): Promise<string> {
  const email = newEmail('inviter');
  await apiSession(email);
  return profileOf(email).code;
}

for (const locale of locales) {
  const t = messages[locale].auth;
  const home = localized(locale, '/demo');

  test.describe(locale, () => {
    test.use({ locale: locale === 'ar' ? 'ar-SA' : 'en-US' });

    test('a signed-in account skips the sign-in page', async ({ page }) => {
      await page.goto(localized(locale, '/sign-in'));
      await expect(page).toHaveURL(new RegExp(`${home}$`));
    });

    test.describe('visitor', () => {
      test.use(visitor);
      test.beforeEach(async ({ context }) => standInForGoogle(context));

      test('the sign-in page renders with the right language and no problems', async ({
        page,
        baseURL,
      }) => {
        const problems = watchProblems(page, baseURL!).filter(
          (problem) => !problem.startsWith('third party: https://accounts.google.com/'),
        );
        await page.goto(localized(locale, '/sign-in'));
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
        await expect(page.getByRole('heading', { level: 1, name: t.signIn.title })).toBeVisible();
        await expect(page).toHaveTitle(`${t.signIn.title} | ${messages[locale].app.name}`);
        expect(problems).toEqual([]);
      });

      test('every page needs an account', async ({ page, request }) => {
        for (const path of ['/demo', '/real/wallet', '/account/settings', '/nothing-here']) {
          const response = await request.get(localized(locale, path), { maxRedirects: 0 });
          expect(response.status(), path).toBe(307);
          const location = new URL(response.headers().location!, 'http://localhost');
          expect(location.pathname, path).toBe(localized(locale, '/sign-in'));
          expect(location.searchParams.get('next'), path).toBe(localized(locale, path));
          expect(response.headers()['cache-control'], path).toContain('no-store');
        }
        await page.goto(localized(locale, '/real/wallet'));
        await expect(page.getByRole('heading', { level: 1, name: t.signIn.title })).toBeVisible();
      });

      test('an invitation link binds the inviter at sign-up, for good', async ({
        page,
        context,
      }) => {
        const code = await inviter();
        const email = newEmail('invited');
        const target = localized(locale, `/real/wallet?ref=${code.toLowerCase()}`);

        await signInWithEmail(page, locale, email, { from: target, expectedReferralCode: code });
        // Back where the visitor was going.
        await expect(page).toHaveURL(new RegExp(`${localized(locale, '/real/wallet')}$`));
        expect(profileOf(email)).toMatchObject({ referrerCode: code, settled: true });
        expect((await context.cookies()).map((cookie) => cookie.name)).not.toContain('ref');

        // Neither a second call nor a direct write changes it.
        const client = await clientOfPage(context);
        const other = await inviter();
        const { data: again } = await client.rpc('settle_referral', { p_code: other });
        expect(again).toBe('already_settled');
        const { error: write } = await client
          .from('profiles')
          .update({ referrer_id: null })
          .eq('referral_code', profileOf(email).code);
        expect(write?.code).toBe('42501');
        expect(profileOf(email).referrerCode).toBe(code);
      });

      test('a sign-in page opened from an invitation shows its code', async ({ page }) => {
        const code = await inviter();
        await page.goto(localized(locale, `/sign-in?ref=${code}`));
        await expect(page.getByLabel(t.signIn.referralCode)).toHaveValue(code);
      });

      test('an unknown code is reported and does not stop the sign-up', async ({ page }) => {
        const email = newEmail('unknown-code');
        await signInWithEmail(page, locale, email, { referralCode: 'ZZZZZZZZ' });
        await expect(page.getByText(t.referral.invalidTitle)).toBeVisible();
        expect(profileOf(email)).toMatchObject({ referrerCode: '', settled: true });
        await page.getByRole('button', { name: t.referral.continue }).click();
        await expect(page).toHaveURL(new RegExp(`${home}$`));
      });

      test('a wrong email code is refused', async ({ page }) => {
        await openSignIn(page, locale);
        await page.getByLabel(t.signIn.email).fill(newEmail('wrong-code'));
        await page.getByRole('button', { name: t.signIn.sendCode }).click();
        await page.getByLabel(t.signIn.code, { exact: true }).fill('000000');
        await page.getByRole('button', { name: t.signIn.verify }).click();
        await expect(page.getByText(t.errors.wrongCode)).toBeVisible();
        await expect(page.getByRole('button', { name: /\d+/ })).toBeVisible();
      });

      test('Google sign-up binds the inviter', async ({ page, context }) => {
        test.skip(!googleClientId, 'NEXT_PUBLIC_GOOGLE_CLIENT_ID is not set for this build');
        const code = await inviter();
        const email = newEmail('google');
        // What Supabase Auth would answer after checking Google's token: a real session of a
        // new account. Google itself cannot be reached from a test.
        const session = await apiSession(email);
        let tokenRequest: Record<string, string> | undefined;
        await context.route('**/auth/v1/token?grant_type=id_token', async (route) => {
          tokenRequest = route.request().postDataJSON() as Record<string, string>;
          await route.fulfill({ json: session });
        });

        await page.goto(localized(locale, `/sign-in?ref=${code}`));
        const google = page.getByRole('button', { name: 'Google (stand-in)' });
        await expect(google).toBeVisible();
        const hashedNonce = await page.evaluate(
          () =>
            (window as unknown as { __googleOptions?: { nonce: string } }).__googleOptions?.nonce,
        );
        await google.click();
        await expect(page).toHaveURL(new RegExp(`${home}$`));

        expect(tokenRequest).toMatchObject({ provider: 'google', id_token: 'stand-in-credential' });
        // Google receives the hash; Supabase Auth receives the value itself.
        expect(hashedNonce).toBe(sha256(tokenRequest!.nonce!));
        expect(profileOf(email)).toMatchObject({ referrerCode: code, settled: true });
      });

      test('two-factor: turn on, sign in with it, remove', async ({ page }, testInfo) => {
        // Long: Supabase Auth sends a new code to the same address only after 60 seconds.
        test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
        test.setTimeout(240_000);
        const email = newEmail('two-factor');
        await signInWithEmail(page, locale, email);
        await expect(page).toHaveURL(new RegExp(`${home}$`));
        // The first code was sent before this point, so 61 seconds from here is enough.
        const firstCodeAt = Date.now();

        await page.goto(localized(locale, '/account/settings'));
        await expect(page.getByTestId('two-factor-off')).toBeVisible();
        await page.getByRole('button', { name: t.security.add }).click();
        const secret = (await page.getByTestId('totp-secret').textContent())!.trim();
        const totp = new TOTP({ secret: Secret.fromBase32(secret) });
        await page.getByLabel(t.signIn.code, { exact: true }).fill(totp.generate());
        await page.getByRole('button', { name: t.security.turnOn }).click();
        await expect(page.getByText(t.security.added)).toBeVisible();
        await expect(page.getByText(t.security.device.replace('{number}', '1'))).toBeVisible();

        await page.getByRole('button', { name: t.signOut }).click();
        await expect(page.getByRole('heading', { level: 1, name: t.signIn.title })).toBeVisible();

        await wait(Math.max(0, firstCodeAt + 61_000 - Date.now()));
        await signInWithEmail(page, locale, email);
        await expect(page.getByRole('heading', { name: t.signIn.secondFactorTitle })).toBeVisible();
        // The app's pages stay closed until the second code.
        await expectStillAtSignIn(page, locale);
        await page.getByLabel(t.signIn.code, { exact: true }).fill(await freshCode(totp));
        await page.getByRole('button', { name: t.signIn.verify }).click();
        await expect(page).toHaveURL(new RegExp(`${home}$`));

        await page.goto(localized(locale, '/account/settings'));
        await page.getByRole('button', { name: t.security.remove }).click();
        await page.getByLabel(t.signIn.code, { exact: true }).fill(await freshCode(totp));
        await page.getByRole('button', { name: t.security.confirmRemove }).click();
        await expect(page.getByText(t.security.removed)).toBeVisible();
        await expect(page.getByTestId('two-factor-off')).toBeVisible();
      });
    });
  });
}

async function expectStillAtSignIn(page: Page, locale: (typeof locales)[number]) {
  const response = await page.request.get(localized(locale, '/demo'), { maxRedirects: 0 });
  expect(response.status()).toBe(307);
  const location = new URL(response.headers().location!, 'http://localhost');
  expect(location.pathname).toBe(localized(locale, '/sign-in'));
}
