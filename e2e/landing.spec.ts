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

    await page.getByRole('link', { name: ar.tryDemo }).first().click();
    await expect(page).toHaveURL('/sign-up');
  });
});

test.describe('the sections', () => {
  const languages = [
    { path: '/', locale: 'ar-SA', text: ar },
    { path: '/en', locale: 'en-US', text: en },
  ] as const;

  for (const { path, locale, text } of languages) {
    test.describe(`in ${locale}`, () => {
      test.use({ locale });

      test('every section has its heading, and a risk paragraph closes the page', async ({
        page,
      }) => {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
        for (const title of [
          text.howItWorks,
          text.spaces.title,
          text.features.title,
          text.security.title,
          text.faq.title,
          text.cta,
        ]) {
          await expect(page.getByRole('heading', { name: title, level: 2 })).toHaveCount(1);
        }
        await expect(page.getByRole('contentinfo')).toContainText(text.footer.risk);
        await expect(page.getByRole('link', { name: 'abuse@king4trade.com' })).toHaveAttribute(
          'href',
          'mailto:abuse@king4trade.com',
        );
      });

      test('a feature row opens and closes', async ({ page }) => {
        await page.goto(path);
        const row = page.getByRole('button', { name: text.features.managed.title });
        await expect(row).toHaveAttribute('aria-expanded', 'false');
        await row.click();
        await expect(row).toHaveAttribute('aria-expanded', 'true');
        await expect(page.getByText(text.features.managed.text)).toBeVisible();
        await row.click();
        await expect(row).toHaveAttribute('aria-expanded', 'false');
      });

      test('a question opens, and the guarantee question answers no', async ({ page }) => {
        await page.goto(path);
        const question = page.getByRole('button', { name: text.faq.guaranteed.question });
        await question.click();
        await expect(question).toHaveAttribute('aria-expanded', 'true');
        await expect(page.getByText(text.faq.guaranteed.answer)).toBeVisible();
      });

      test('"How it works" in the top bar scrolls to the section', async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto(path);
        await page.getByRole('navigation', { name: text.nav }).getByRole('link').click();
        await expect(page).toHaveURL(/#how$/);
        await expect(page.locator('#how')).toBeInViewport();
      });
    });
  }
});

test.describe('trust pages', () => {
  // An Arabic device: "/" would send any other one to /en.
  test.use({ locale: 'ar-SA' });

  test('open to visitors, linked from the footer, in both languages', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('contentinfo').getByRole('link', { name: ar.trust.links.about }).click();
    await expect(page.getByRole('heading', { level: 1, name: ar.trust.about.title })).toBeVisible();
    await expect(page.getByRole('main').getByText('abuse@king4trade.com')).toBeVisible();

    await page.getByRole('contentinfo').getByRole('link', { name: ar.trust.links.risks }).click();
    await expect(page.getByRole('heading', { level: 1, name: ar.trust.risks.title })).toBeVisible();
    await expect(page.getByText(ar.trust.risks.items.lossLimit.body)).toBeVisible();

    await page.goto('/en/terms');
    await expect(page.getByRole('heading', { level: 1, name: en.trust.links.terms })).toBeVisible();
    await expect(page.getByText(en.trust.terms.sections.trades.body)).toBeVisible();
    await page.goto('/en/privacy');
    await expect(
      page.getByRole('heading', { level: 1, name: en.trust.links.privacy }),
    ).toBeVisible();
    await expect(page.getByText(en.trust.privacy.sections.cookies.body)).toBeVisible();
  });
});

test.describe('search engines', () => {
  test('each page names its two languages and its share picture', async ({ request }) => {
    const html = await (await open(request, '/risks', 'ar')).text();
    expect(html).toContain('hrefLang="en" href="https://king4trade.com/en/risks"');
    expect(html).toContain('rel="canonical" href="https://king4trade.com/risks"');
    expect(html).toContain('property="og:image" content="https://king4trade.com/og.png"');
    expect((await request.get('/og.png')).headers()['content-type']).toBe('image/png');
  });

  test('the sitemap lists the public pages; crawlers stay out before production', async ({
    request,
  }) => {
    const sitemap = await (await request.get('/sitemap.xml')).text();
    expect(sitemap).toContain('<loc>https://king4trade.com/about</loc>');
    expect(sitemap).not.toContain('/real');
    expect(await (await request.get('/robots.txt')).text()).toContain('Disallow: /');
  });
});
