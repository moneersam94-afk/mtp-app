import { expect, test, type Page } from '@playwright/test';

import { horizontalOverflow, locales, localized, messages } from './support';

const isDesktop = (page: Page) => page.viewportSize()!.width >= 1024;

/** The tab bar on phones, the sidebar on desktop: exactly one of them is visible. */
const spaceNav = (page: Page, locale: 'ar' | 'en') =>
  page
    .getByRole('navigation', { name: messages[locale].shell.spaceNavigation, exact: true })
    .filter({ visible: true });

const switcher = (page: Page, locale: 'ar' | 'en') =>
  page
    .getByRole('navigation', { name: messages[locale].spaces.switcher, exact: true })
    .filter({ visible: true });

for (const locale of locales) {
  const t = messages[locale];

  test.describe(locale, () => {
    test.use({ locale: locale === 'ar' ? 'ar-SA' : 'en-US' });

    test('the switcher changes space, badge, color and tabs', async ({ page }) => {
      await page.goto(localized(locale, '/demo'));
      const badge = page.getByTestId('space-badge');
      const background = () => badge.evaluate((node) => getComputedStyle(node).backgroundColor);

      await expect(badge).toHaveText(t.spaces.demoBadge);
      await expect(spaceNav(page, locale)).toHaveCount(1);
      await expect(spaceNav(page, locale).getByRole('link')).toHaveCount(5);
      const demoColor = await background();

      await switcher(page, locale).getByRole('link', { name: t.spaces.real, exact: true }).click();

      await expect(page).toHaveURL(localized(locale, '/real'));
      await expect(badge).toHaveText(t.spaces.realBadge);
      await expect(
        switcher(page, locale).getByRole('link', { name: t.spaces.real, exact: true }),
      ).toHaveAttribute('aria-current', 'true');
      await expect(spaceNav(page, locale).getByRole('link')).toHaveText([
        t.screens.realHome.tab,
        t.screens.realTrades.tab,
        t.screens.wallet.tab,
        t.screens.results.tab,
        t.screens.academy.tab,
      ]);
      expect(await background()).not.toBe(demoColor);
    });

    test('tabs navigate and mark only the current screen', async ({ page }) => {
      await page.goto(localized(locale, '/real'));
      await spaceNav(page, locale)
        .getByRole('link', { name: t.screens.wallet.tab, exact: true })
        .click();

      await expect(page).toHaveURL(localized(locale, '/real/wallet'));
      await expect(spaceNav(page, locale).locator('[aria-current=page]')).toHaveText([
        t.screens.wallet.tab,
      ]);
    });

    test('account screens keep the space the person came from', async ({ page }) => {
      for (const space of ['real', 'demo'] as const) {
        await page.goto(localized(locale, `/${space}`));
        await page.getByRole('link', { name: t.shell.account, exact: true }).click();
        await expect(page).toHaveURL(localized(locale, '/account'));
        await expect(page.getByTestId('space-badge')).toHaveText(t.spaces[`${space}Badge`]);

        await page
          .getByRole('main')
          .getByRole('link', { name: t.screens.team.title, exact: true })
          .click();
        await expect(page).toHaveURL(localized(locale, '/account/team'));
        await expect(page.getByTestId('space-badge')).toHaveText(t.spaces[`${space}Badge`]);
      }
    });

    test('merely showing the link to a space does not record it as used', async ({
      page,
      context,
    }) => {
      await page.goto(localized(locale, '/demo'), { waitUntil: 'networkidle' });
      await switcher(page, locale).getByRole('link').last().hover();
      await page.waitForLoadState('networkidle');
      const cookies = await context.cookies();
      expect(cookies.find(({ name }) => name === 'space')?.value).toBe('demo');
    });

    test('the language switch keeps the screen', async ({ page, context }) => {
      const other = locale === 'ar' ? 'en' : 'ar';
      await page.goto(localized(locale, '/real/wallet'));
      await page.getByRole('link', { name: t.language.switch, exact: true }).click();

      await expect(page).toHaveURL(localized(other, '/real/wallet'));
      await expect(page.locator('html')).toHaveAttribute('dir', other === 'ar' ? 'rtl' : 'ltr');
      await expect(
        page.getByRole('heading', { level: 1, name: messages[other].screens.wallet.title }),
      ).toBeVisible();
      const cookies = await context.cookies();
      expect(cookies.find(({ name }) => name === 'locale')?.value).toBe(other);
    });

    test('works with a keyboard from the first Tab', async ({ page, browserName }) => {
      // Playwright's WebKit for phones ignores the Tab key. Safari is checked by hand.
      test.skip(browserName === 'webkit', 'the engine ignores Tab in this mode');
      await page.goto(localized(locale, '/demo'));
      await page.keyboard.press('Tab');
      const skip = page.getByRole('link', { name: t.shell.skip });
      await expect(skip).toBeFocused();
      await expect(skip).toBeInViewport();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('main')).toBeFocused();
    });

    test('touch targets are at least 44 px', async ({ page }) => {
      for (const path of ['/demo', '/real', '/account']) {
        await page.goto(localized(locale, path));
        const small = await page.locator('a:visible, button:visible').evaluateAll((nodes) =>
          nodes
            .filter((node) => !node.matches('.sr-only'))
            .map((node) => ({ text: node.textContent, box: node.getBoundingClientRect() }))
            .filter(({ box }) => box.width < 44 || box.height < 44)
            .map(({ text, box }) => `${text}: ${box.width}x${box.height}`),
        );
        expect(small, path).toEqual([]);
      }
    });

    for (const [name, width, rootSize] of [
      ['320 px wide', 320, '100%'],
      ['text at 200%', 390, '200%'],
      ['320 px wide with text at 200%', 320, '200%'],
    ] as const) {
      test(`fits: ${name}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        for (const path of ['/demo', '/real', '/account']) {
          await page.goto(localized(locale, path));
          await page.evaluate((size) => {
            document.documentElement.style.fontSize = size;
          }, rootSize);
          expect(await horizontalOverflow(page), path).toBeLessThanOrEqual(0);

          // A tab label must stay inside its own tab, or it would run into its neighbor.
          const spilling = await spaceNav(page, locale)
            .getByRole('link')
            .evaluateAll((links) =>
              links
                .filter((link) => link.scrollWidth > link.clientWidth)
                .map((link) => link.textContent),
            );
          expect(spilling, path).toEqual([]);
        }
      });
    }

    for (const rootSize of ['100%', '200%']) {
      test(`the badge and the tabs stay visible while scrolling (text ${rootSize})`, async ({
        page,
      }) => {
        for (const space of ['demo', 'real'] as const) {
          // React removes foreign nodes that are added before it takes over the page.
          await page.goto(localized(locale, `/${space}`), { waitUntil: 'networkidle' });
          await page.evaluate((size) => {
            document.documentElement.style.fontSize = size;
            const tall = document.createElement('div');
            tall.style.height = '4000px';
            document.querySelector('main')!.append(tall);
            window.scrollTo(0, 2000);
          }, rootSize);
          expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(1000);

          await expect(page.getByTestId('space-badge')).toBeInViewport({ ratio: 1 });
          await expect(spaceNav(page, locale).getByRole('link').first()).toBeInViewport();

          // What stays on screen must leave most of it to the content.
          const header = (await page.getByRole('banner').boundingBox())!;
          expect(header.height).toBeLessThan(page.viewportSize()!.height * 0.3);
        }
      });
    }

    test('shows the sidebar on desktop and the tab bar elsewhere', async ({ page }) => {
      await page.goto(localized(locale, '/demo'));
      const box = (await spaceNav(page, locale).boundingBox())!;
      const viewport = page.viewportSize()!;
      if (isDesktop(page)) {
        // At the start edge: right in Arabic, left in English.
        if (locale === 'ar') expect(box.x + box.width).toBeGreaterThan(viewport.width - 40);
        else expect(box.x).toBeLessThan(40);
      } else {
        expect(box.y + box.height).toBeGreaterThan(viewport.height - 2);
        expect(box.width).toBeGreaterThan(viewport.width - 2);
      }
    });
  });
}

test.describe('dark mode', () => {
  test('follows the system', async ({ page }) => {
    const background = () =>
      page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/demo');
    const light = await background();
    await page.emulateMedia({ colorScheme: 'dark' });
    expect(await background()).not.toBe(light);
  });
});
