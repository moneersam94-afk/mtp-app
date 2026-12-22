import { expect, test, type APIResponse } from '@playwright/test';

import { messages } from './support';

const ar = messages.ar.landing;
const en = messages.en.landing;

// The landing page is for visitors without an account (task 1.13).
test.use({ storageState: { cookies: [], origins: [] } });

const open = (
  request: { get: (url: string, options?: object) => Promise<APIResponse> },
  path: string,
  language: string,
  cookie = '',
) =>
  request.get(path, {
    maxRedirects: 0,
    headers: { 'Accept-Language': language, ...(cookie && { Cookie: cookie }) },
  });

test.describe('first visit to /', () => {
  test('an Arabic device gets the Arabic page, which any cache may keep', async ({ request }) => {
    const response = await open(request, '/', 'ar-SA,ar;q=0.9');
    expect(response.status()).toBe(200);
    expect(await response.text()).toContain(ar.headlineAccent);
    const cache = response.headers()['cache-control'] ?? '';
    expect(cache).not.toContain('no-store');
    expect(cache).not.toContain('private');
    expect(response.headers()).not.toHaveProperty('set-cookie');
    expect(response.headers()['x-robots-tag']).toBe('noindex, nofollow');
  });

  test('an English device is sent to /en', async ({ request, baseURL }) => {
    const response = await open(request, '/?utm=x', 'en-US,en;q=0.9');
    expect(response.status()).toBe(307);
    const location = new URL(response.headers()['location']!, baseURL);
    expect(location.pathname + location.search).toBe('/en?utm=x');
  });

  test('a chosen language wins over the device', async ({ request, baseURL }) => {
    const arabic = await open(request, '/', 'en-US', 'locale=ar');
    expect(arabic.status()).toBe(200);
    expect(await arabic.text()).toContain(ar.headlineAccent);

    const english = await open(request, '/', 'ar-SA', 'locale=en');
    expect(english.status()).toBe(307);
    expect(new URL(english.headers()['location']!, baseURL).pathname).toBe('/en');
  });

  test('/en is English whatever the device', async ({ request }) => {
    const response = await open(request, '/en', 'ar-SA');
    expect(response.status()).toBe(200);
    expect(await response.text()).toContain(en.headlineAccent);
  });

  test('an invitation is kept for the sign-up, and that answer is never cached', async ({
    request,
  }) => {
    const response = await open(request, '/?ref=ABCDEFGH', 'ar-SA');
    expect(response.status()).toBe(200);
    expect(response.headers()['set-cookie']).toContain('ref=ABCDEFGH');
    expect(response.headers()['cache-control']).toContain('no-store');
  });
});

test.describe('the page', () => {
  test.use({ locale: 'ar-SA' });

  test('leads to the demo through sign-up, and explains how it works', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(ar.headline);

    await page.getByRole('main').getByRole('link', { name: ar.howItWorks }).click();
    await expect(page).toHaveURL('/#how');
    await expect(page.getByRole('heading', { name: ar.howItWorks, level: 2 })).toBeInViewport();

    await page.getByRole('link', { name: ar.tryDemo }).click();
    await expect(page).toHaveURL('/sign-up');
  });
});
