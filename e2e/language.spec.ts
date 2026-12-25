import { expect, test, type Page } from '@playwright/test';

import { messages } from './support';

const t = messages.ar.language;
const suggestion = (page: Page) => page.getByRole('region', { name: t.suggestionLabel });

test.describe('home redirect', () => {
  const cases = [
    { path: '/', cookies: {}, target: '/demo/wallet' },
    { path: '/en', cookies: {}, target: '/en/demo/wallet' },
    { path: '/', cookies: { space: 'real' }, target: '/real/wallet' },
    { path: '/', cookies: { locale: 'en', space: 'real' }, target: '/en/real/wallet' },
    { path: '/', cookies: { space: '//evil.example' }, target: '/demo/wallet' },
    // The referral code must survive the redirect (task 1.1 depends on it).
    { path: '/?ref=abc', cookies: {}, target: '/demo/wallet?ref=abc' },
  ];

  for (const { path, cookies, target } of cases) {
    // Signed in: a visitor without an account sees the landing page (e2e/landing.spec.ts).
    test(`${path} with ${JSON.stringify(cookies)} leads to ${target}`, async ({
      context,
      baseURL,
    }) => {
      await context.addCookies(
        Object.entries(cookies).map(([name, value]) => ({
          name,
          value: encodeURIComponent(value),
          url: baseURL!,
        })),
      );
      const response = await context.request.get(path, {
        maxRedirects: 0,
        headers: { 'Accept-Language': 'en-US' },
      });
      expect(response.status()).toBe(307);
      const location = new URL(response.headers()['location']!, baseURL);
      expect(location.origin).toBe(baseURL);
      expect(location.pathname + location.search).toBe(target);
      expect(response.headers()['cache-control']).toContain('no-store');
    });
  }

  test('/ar is not a second address for the same page', async ({ page }) => {
    await page.goto('/ar/real/wallet');
    await expect(page).toHaveURL('/real/wallet');
  });

  test('the last space opens next time', async ({ page, context }) => {
    await page.goto('/real/wallet');
    // It is stored once the page is interactive.
    await expect
      .poll(async () => (await context.cookies()).find(({ name }) => name === 'space')?.value)
      .toBe('real');
    await page.goto('/');
    await expect(page).toHaveURL('/real/wallet');
  });
});

test.describe('with an English browser', () => {
  test.use({ locale: 'en-US' });

  test('an Arabic link opens in Arabic and suggests English', async ({ page }) => {
    await page.goto('/real/wallet');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
    await expect(suggestion(page)).toBeVisible();

    await suggestion(page).getByRole('link', { name: t.suggestionAccept }).click();
    await expect(page).toHaveURL('/en/real/wallet');
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');

    await page.goto('/');
    await expect(page).toHaveURL('/en/real/wallet');
  });

  test('declining is remembered', async ({ page }) => {
    await page.goto('/demo/wallet');
    await suggestion(page).getByRole('button', { name: t.suggestionDismiss }).click();
    await expect(suggestion(page)).toHaveCount(0);
    await page.reload({ waitUntil: 'networkidle' });
    await expect(suggestion(page)).toHaveCount(0);
    await page.goto('/');
    await expect(page).toHaveURL('/demo/wallet');
  });

  test('never appears on an English page', async ({ page }) => {
    await page.goto('/en/demo', { waitUntil: 'networkidle' });
    await expect(suggestion(page)).toHaveCount(0);
  });
});

test.describe('with an Arabic browser', () => {
  test.use({ locale: 'ar-SA' });

  test('nothing is suggested', async ({ page }) => {
    await page.goto('/demo/wallet', { waitUntil: 'networkidle' });
    await expect(suggestion(page)).toHaveCount(0);
  });
});
