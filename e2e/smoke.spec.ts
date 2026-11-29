import { expect, test } from '@playwright/test';

import messages from '../messages/ar.json' with { type: 'json' };

test.describe('placeholder page', () => {
  test('renders in Arabic, right to left', async ({ page }) => {
    const response = await page.goto('/');

    expect(response?.status()).toBe(200);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(
      page.getByRole('heading', { level: 1, name: messages.placeholder.title }),
    ).toBeVisible();
  });

  test('applies Tailwind styles', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('font-weight', '600');
  });

  test('loads without errors, failed requests or third-party requests', async ({
    page,
    baseURL,
  }) => {
    const problems: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(`console: ${message.text()}`);
    });
    page.on('pageerror', (error) => problems.push(`page: ${error.message}`));
    page.on('requestfailed', (request) => problems.push(`failed: ${request.url()}`));
    page.on('request', (request) => {
      const { origin, protocol } = new URL(request.url());
      if (protocol.startsWith('http') && origin !== baseURL) {
        problems.push(`third party: ${request.url()}`);
      }
    });

    await page.goto('/', { waitUntil: 'networkidle' });
    expect(problems).toEqual([]);
  });

  test('never scrolls sideways', async ({ page }) => {
    await page.goto('/');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('is hidden from search engines and does not advertise the framework', async ({ page }) => {
    const response = await page.goto('/');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    expect(response?.headers()).not.toHaveProperty('x-powered-by');
  });
});
