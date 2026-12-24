import { expect, test, type Locator, type Page } from '@playwright/test';

import { newEmail, standInForGoogle, TURNSTILE_TEST_TOKEN } from './auth-support';
import { localized, locales, messages } from './support';

type CaptchaEvent = 'ready' | 'expired' | 'error';

// The browser's Cloudflare script is replaced. The test controls when it responds,
// which also allows the page to render and hydrate before the network request completes.
const cloudflareScript = `(() => {
  const widgets = new Map();
  let attempt = 0;
  let current;
  window.testCaptcha = {
    attempt: () => attempt,
    signal(event, token) {
      const options = widgets.get(current);
      if (!options) throw new Error('No current Turnstile widget');
      if (event === 'ready') options.callback(token);
      if (event === 'expired') options['expired-callback']();
      if (event === 'error') options['error-callback']('110600');
    },
  };
  window.turnstile = {
    render(parent, options) {
      const id = 'test-widget-' + ++attempt;
      widgets.set(id, options);
      current = id;
      return id;
    },
    reset(id) {
      if (widgets.has(id)) {
        attempt += 1;
        current = id;
      }
    },
    remove(id) { widgets.delete(id); },
  };
})();`;

type TestCaptchaWindow = Window & {
  testCaptcha?: {
    attempt: () => number;
    signal: (event: CaptchaEvent, token: string) => void;
  };
};

async function controlCaptcha(page: Page, beforeScript = Promise.resolve()) {
  await page.route('https://challenges.cloudflare.com/**', async (route) => {
    await beforeScript;
    await route.fulfill({ contentType: 'text/javascript', body: cloudflareScript });
  });
}

function attempts(page: Page) {
  return page.evaluate(() => (window as TestCaptchaWindow).testCaptcha?.attempt() ?? 0);
}

async function signal(page: Page, event: CaptchaEvent) {
  await page.evaluate(
    ({ event, token }) => (window as TestCaptchaWindow).testCaptcha!.signal(event, token),
    { event, token: TURNSTILE_TEST_TOKEN },
  );
}

async function expectWaiting(button: Locator) {
  await expect(button).toBeDisabled();
  await expect(button).not.toHaveAttribute('aria-busy', 'true');
  await expect(button.locator('svg.motion-safe\\:animate-spin')).toHaveCount(0);
}

async function expectMark(page: Page, name: string) {
  await expect
    .poll(() => page.evaluate((mark) => performance.getEntriesByName(mark).length, name))
    .toBeGreaterThan(0);
}

for (const locale of locales) {
  const t = messages[locale].auth;

  test.describe(`${locale}: authentication readiness`, () => {
    test.use({ storageState: { cookies: [], origins: [] } });
    test.beforeEach(async ({ context }) => standInForGoogle(context));

    test('password and passkey controls wait without showing a running action', async ({
      page,
    }, info) => {
      const script = Promise.withResolvers<void>();
      await controlCaptcha(page, script.promise);
      const response = await page.goto(localized(locale, '/sign-in'), { waitUntil: 'commit' });
      expect(response?.status()).toBe(200);
      try {
        await expect(page.getByRole('heading', { level: 1, name: t.signIn.title })).toBeVisible();
        await expectMark(page, 'auth:hydrated');
        const password = page.getByRole('button', { name: t.signIn.submit, exact: true });
        await expectWaiting(password);
        const passkey = page.getByRole('button', { name: t.passkeys.signIn });
        const supportsPasskeys = await page.evaluate(
          () =>
            window.isSecureContext &&
            !!navigator.credentials &&
            typeof PublicKeyCredential === 'function',
        );
        if (supportsPasskeys) await expectWaiting(passkey);

        // The rendered form and its alternative sign-in controls are available even while the
        // script itself is still blocked here.
        await expect(page.getByRole('button', { name: t.signIn.useCode })).toBeEnabled();
        expect(await attempts(page)).toBe(0);
        script.resolve();
        await expect.poll(() => attempts(page)).toBeGreaterThan(0);
        await expectMark(page, 'auth:captcha-render');
        await expectWaiting(password);
        if (supportsPasskeys) await expectWaiting(passkey);

        await signal(page, 'ready');
        await expect(password).toBeEnabled();
        if (supportsPasskeys) await expect(passkey).toBeEnabled();
        await expectMark(page, 'auth:captcha-ready');

        const timings = await page.evaluate(() => {
          const navigation = performance.getEntriesByType(
            'navigation',
          )[0] as PerformanceNavigationTiming;
          const mark = (name: string) => performance.getEntriesByName(name)[0]!.startTime;
          return {
            responseStart: navigation.responseStart,
            responseEnd: navigation.responseEnd,
            serverPage: performance.getEntriesByName('auth:server-page')[0]!.duration,
            hydrated: mark('auth:hydrated'),
            captchaRender: mark('auth:captcha-render'),
            captchaReady: mark('auth:captcha-ready'),
          };
        });
        await info.attach('auth-readiness-ms', {
          body: JSON.stringify(timings),
          contentType: 'application/json',
        });
        expect(timings.serverPage).toBeGreaterThanOrEqual(0);
        expect(timings.hydrated).toBeGreaterThanOrEqual(timings.responseStart);
        expect(timings.captchaRender).toBeGreaterThanOrEqual(timings.hydrated);
        expect(timings.captchaReady).toBeGreaterThanOrEqual(timings.captchaRender);

        const beforeExpiry = await attempts(page);
        await signal(page, 'expired');
        await expectWaiting(password);
        if (supportsPasskeys) await expectWaiting(passkey);
        await expectMark(page, 'auth:captcha-expired');
        await expect.poll(() => attempts(page)).toBeGreaterThan(beforeExpiry);
        await signal(page, 'ready');
        await expect(password).toBeEnabled();
        if (supportsPasskeys) await expect(passkey).toBeEnabled();
      } finally {
        script.resolve();
      }
    });

    test('sign-up recovers from a Turnstile error when the visitor retries', async ({ page }) => {
      await controlCaptcha(page);
      await page.goto(localized(locale, '/sign-up'));
      const submit = page.getByRole('button', { name: t.signUp.submit, exact: true });
      await expect.poll(() => attempts(page)).toBeGreaterThan(0);
      await expectWaiting(submit);
      const firstAttempt = await attempts(page);
      await signal(page, 'error');
      await expectMark(page, 'auth:captcha-error');
      await expectWaiting(submit);
      const retry = page.getByTestId('captcha-retry');
      await expect(retry).toBeVisible();
      await retry.click();
      await expect.poll(() => attempts(page)).toBeGreaterThan(firstAttempt);
      await expectWaiting(submit);
      await signal(page, 'ready');
      await expect(submit).toBeEnabled();
      await expect(retry).toBeHidden();
    });

    test('a failed email-code request consumes its CAPTCHA and awaits a new answer', async ({
      page,
    }) => {
      await controlCaptcha(page);
      // The request stays in the browser. No mail service or Supabase account is needed.
      const requests: unknown[] = [];
      await page.route('**/auth/v1/otp', async (route) => {
        const headers = {
          'access-control-allow-origin': '*',
          'access-control-allow-headers':
            route.request().headers()['access-control-request-headers'] ??
            'authorization, apikey, content-type, x-client-info, x-supabase-api-version',
          'access-control-allow-methods': 'POST, OPTIONS',
        };
        if (route.request().method() === 'OPTIONS') {
          await route.fulfill({ status: 204, headers });
          return;
        }
        requests.push(route.request().postDataJSON());
        await route.fulfill({
          status: 400,
          headers,
          json: { code: 'captcha_failed', msg: 'captcha verification failed' },
        });
      });
      await page.goto(localized(locale, '/sign-in'));
      await expect.poll(() => attempts(page)).toBeGreaterThan(0);
      await signal(page, 'ready');
      await expect(page.getByRole('button', { name: t.signIn.submit, exact: true })).toBeEnabled();
      const beforeSwitch = await attempts(page);
      await page.getByRole('button', { name: t.signIn.useCode }).click();
      const submit = page.getByRole('button', { name: t.signIn.sendCode, exact: true });
      await page.getByLabel(t.signIn.email).fill(newEmail('captcha'));
      await expect.poll(() => attempts(page)).toBeGreaterThan(beforeSwitch);
      await expectWaiting(submit);
      expect(requests).toHaveLength(0);

      await signal(page, 'ready');
      await expect(submit).toBeEnabled();
      const beforeSend = await attempts(page);
      await submit.click();
      await expect(page.getByText(t.errors.human, { exact: true })).toBeVisible();
      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatchObject({
        create_user: false,
        gotrue_meta_security: { captcha_token: TURNSTILE_TEST_TOKEN },
      });
      await expect.poll(() => attempts(page)).toBeGreaterThan(beforeSend);
      await expectWaiting(submit);
      await signal(page, 'ready');
      await expect(submit).toBeEnabled();
    });

    test('an unresponsive widget has a deadline and a useful retry', async ({ page }) => {
      await page.clock.install();
      await controlCaptcha(page);
      await page.goto(localized(locale, '/sign-up'));
      await expect.poll(() => attempts(page)).toBeGreaterThan(0);
      const submit = page.getByRole('button', { name: t.signUp.submit, exact: true });
      const retry = page.getByTestId('captcha-retry');
      await expectWaiting(submit);
      await expect(retry).toBeHidden();
      const beforeTimeout = await attempts(page);
      await page.clock.fastForward(21_000);
      await expect(retry).toBeVisible();
      await expectWaiting(submit);
      await retry.click();
      await expect.poll(() => attempts(page)).toBeGreaterThan(beforeTimeout);
      await signal(page, 'ready');
      await expect(submit).toBeEnabled();
    });

    test('a failed script download can be retried without reloading the form', async ({ page }) => {
      let allowScript = false;
      await page.route('https://challenges.cloudflare.com/**', async (route) => {
        if (!allowScript) {
          await route.abort('failed');
          return;
        }
        await route.fulfill({ contentType: 'text/javascript', body: cloudflareScript });
      });
      await page.goto(localized(locale, '/sign-up'));
      const submit = page.getByRole('button', { name: t.signUp.submit, exact: true });
      await expectWaiting(submit);
      await expectMark(page, 'auth:captcha-error');
      const retry = page.getByTestId('captcha-retry');
      await expect(retry).toBeVisible();
      // Typed once the failure shows, so the page has started: WebKit can drop text typed in
      // the same instant the field stops being read-only.
      const email = page.getByLabel(t.signIn.email);
      const address = newEmail('script-retry');
      await email.fill(address);
      await expect(email).toHaveValue(address);
      allowScript = true;
      await retry.click();
      await expect.poll(() => attempts(page)).toBeGreaterThan(0);
      await expect(email).toHaveValue(address);
      await signal(page, 'ready');
      await expect(submit).toBeEnabled();
    });
  });
}
