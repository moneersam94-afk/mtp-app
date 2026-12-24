import { expect, test, type Page } from '@playwright/test';

import { horizontalOverflow, locales, localized, messages } from './support';

const isDesktop = (page: Page) => page.viewportSize()!.width >= 1024;

/** The tab bar on phones, the sidebar on desktop: exactly one of them is visible. */
const tabs = (page: Page, locale: 'ar' | 'en') =>
  page
    .getByRole('navigation', { name: messages[locale].shell.tabs, exact: true })
    .filter({ visible: true });

const switcher = (page: Page, locale: 'ar' | 'en') =>
  page.getByRole('navigation', { name: messages[locale].spaces.switcher, exact: true });

for (const locale of locales) {
  const t = messages[locale];
  const tabNames = [t.tabs.wallet, t.tabs.trading, t.tabs.casino, t.tabs.team, t.tabs.academy];

  test.describe(locale, () => {
    test.use({ locale: locale === 'ar' ? 'ar-SA' : 'en-US' });

    test('the switcher changes space, badge, color, and keeps the same tabs', async ({ page }) => {
      await page.goto(localized(locale, '/demo/wallet'));
      const badge = page.getByTestId('space-badge');
      const current = tabs(page, locale).locator('[aria-current=page]');
      const color = () => current.evaluate((node) => getComputedStyle(node).color);

      await expect(badge).toHaveText(t.shell.demoBanner);
      await expect(tabs(page, locale)).toHaveCount(1);
      await expect(tabs(page, locale).getByRole('link')).toHaveText(tabNames);
      const demoColor = await color();

      await switcher(page, locale)
        .getByRole('link', { name: t.spaces.realBadge, exact: true })
        .click();

      await expect(page).toHaveURL(localized(locale, '/real/wallet'));
      await expect(badge).toHaveCount(0);
      await expect(
        switcher(page, locale).getByRole('link', { name: t.spaces.realBadge, exact: true }),
      ).toHaveAttribute('aria-current', 'true');
      await expect(tabs(page, locale).getByRole('link')).toHaveText(tabNames);
      expect(await color()).not.toBe(demoColor);
    });

    test('the switcher opens the same section in the other space', async ({ page }) => {
      await page.goto(localized(locale, '/real/trading'));
      await switcher(page, locale)
        .getByRole('link', { name: t.spaces.demoBadge, exact: true })
        .click();
      await expect(page).toHaveURL(localized(locale, '/demo/trading'));
    });

    test('tabs navigate and mark only the current one', async ({ page }) => {
      await page.goto(localized(locale, '/real/wallet'));
      await tabs(page, locale).getByRole('link', { name: t.tabs.trading, exact: true }).click();

      await expect(page).toHaveURL(localized(locale, '/real/trades'));
      await expect(tabs(page, locale).locator('[aria-current=page]')).toHaveText([t.tabs.trading]);
      await page.getByTestId('results-link').click();
      await expect(page).toHaveURL(localized(locale, '/real/results'));
      await expect(tabs(page, locale).locator('[aria-current=page]')).toHaveText([t.tabs.trading]);
    });

    test('shared screens keep the space the person came from', async ({ page }) => {
      for (const space of ['real', 'demo'] as const) {
        await page.goto(localized(locale, `/${space}/wallet`));
        await tabs(page, locale).getByRole('link', { name: t.tabs.team, exact: true }).click();
        await expect(page).toHaveURL(localized(locale, '/account/team'));
        await expect(page.getByTestId('space-badge')).toHaveCount(space === 'demo' ? 1 : 0);

        await page.getByTestId('challenges-link').click();
        await expect(page).toHaveURL(localized(locale, '/challenges'));
        await expect(page.getByTestId('space-badge')).toHaveCount(space === 'demo' ? 1 : 0);
      }
    });

    test('on a shared screen the switcher changes the tint in place', async ({ page }) => {
      await page.goto(localized(locale, '/demo/wallet'));
      await tabs(page, locale).getByRole('link', { name: t.tabs.academy, exact: true }).click();
      // The bar stays on screen while the academy loads: wait until it is the academy's.
      await expect(page).toHaveURL(localized(locale, '/academy'));
      await expect(page.getByTestId('space-badge')).toBeVisible();

      await switcher(page, locale)
        .getByRole('link', { name: t.spaces.realBadge, exact: true })
        .click();
      await expect(page).toHaveURL(localized(locale, '/academy'));
      await expect(page.getByTestId('space-badge')).toHaveCount(0);
    });

    test('old addresses lead to their new place', async ({ page }) => {
      for (const [from, to] of [
        ['/demo', '/demo/wallet'],
        ['/real', '/real/wallet'],
        ['/demo/academy', '/academy'],
        ['/demo/challenges', '/challenges'],
      ] as const) {
        await page.goto(localized(locale, from));
        await expect(page, from).toHaveURL(localized(locale, to));
      }
    });

    test('the avatar menu holds the account, and no admin link for a subscriber', async ({
      page,
    }) => {
      await page.goto(localized(locale, '/real/wallet'));
      await page.getByTestId('account-menu').click();
      const menu = page.getByRole('menu');
      await expect(menu.getByRole('menuitem', { name: t.screens.levels.title })).toBeVisible();
      await expect(menu.getByRole('menuitem', { name: t.shell.menu.settings })).toBeVisible();
      await expect(menu.getByRole('menuitem', { name: t.screens.support.title })).toBeVisible();
      await expect(menu.getByTestId('account-verification')).not.toContainText('…');
      await expect(menu.getByRole('menuitem', { name: t.shell.menu.admin })).toHaveCount(0);

      await menu.getByRole('menuitem', { name: t.shell.menu.settings }).click();
      await expect(page).toHaveURL(localized(locale, '/account/settings'));
    });

    test('the account screen gathers the account, and old addresses lead to it', async ({
      page,
    }) => {
      await page.goto(localized(locale, '/real/wallet'));
      await page.getByTestId('account-menu').click();
      await page.getByTestId('account-menu-card').click();
      await expect(page).toHaveURL(localized(locale, '/account/settings'));
      await expect(page.getByTestId('account-card')).toBeVisible();
      await expect(page.getByTestId('account-level')).toBeVisible();

      await page.goto(localized(locale, '/account'));
      await expect(page).toHaveURL(localized(locale, '/account/settings'));
      await page.goto(localized(locale, '/account/notifications/preferences'));
      await expect(page).toHaveURL(localized(locale, '/account/settings/notifications'));
    });

    test('the levels screen shows the level, the five levels and the rank', async ({ page }) => {
      await page.goto(localized(locale, '/account/levels'));
      await expect(page.getByTestId('level-name')).toHaveText(t.trades.limits.levels.bronze);
      await expect(page.getByTestId('level-ladder').locator('li')).toHaveCount(5);
      await expect(
        page.getByTestId('level-ladder').locator('li[aria-current="true"]'),
      ).toHaveAttribute('data-level', 'bronze');
      await expect(page.getByTestId('level-team-rank')).toBeVisible();
    });

    test('merely showing the link to a space does not record it as used', async ({
      page,
      context,
    }) => {
      await page.goto(localized(locale, '/demo/wallet'), { waitUntil: 'networkidle' });
      await switcher(page, locale)
        .getByRole('link', { name: t.spaces.realBadge, exact: true })
        .hover();
      await page.waitForLoadState('networkidle');
      const cookies = await context.cookies();
      expect(cookies.find(({ name }) => name === 'space')?.value).toBe('demo');
    });

    test('the language switch in settings keeps the screen', async ({ page, context }) => {
      const other = locale === 'ar' ? 'en' : 'ar';
      await page.goto(localized(locale, '/account/settings'));
      await page.getByRole('link', { name: t.language.switch, exact: true }).click();

      await expect(page).toHaveURL(localized(other, '/account/settings'));
      await expect(page.locator('html')).toHaveAttribute('dir', other === 'ar' ? 'rtl' : 'ltr');
      const cookies = await context.cookies();
      expect(cookies.find(({ name }) => name === 'locale')?.value).toBe(other);
    });

    test('works with a keyboard from the first Tab', async ({ page, browserName }) => {
      // Playwright's WebKit for phones ignores the Tab key. Safari is checked by hand.
      test.skip(browserName === 'webkit', 'the engine ignores Tab in this mode');
      await page.goto(localized(locale, '/demo/wallet'));
      await page.keyboard.press('Tab');
      const skip = page.getByRole('link', { name: t.shell.skip });
      await expect(skip).toBeFocused();
      await expect(skip).toBeInViewport();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('main')).toBeFocused();
    });

    const paths = ['/demo/wallet', '/real/trading', '/real/casino', '/account/settings'];

    test('touch targets are at least 44 px', async ({ page }) => {
      for (const path of paths) {
        await page.goto(localized(locale, path));
        // Measure the settled screen: a block still rising in is measured through its
        // moving transform (43.9999 px). Endless effects, like the card's shine, are skipped.
        await page.evaluate(() =>
          Promise.all(
            document
              .getAnimations()
              .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
              .map((animation) => animation.finished),
          ),
        );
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
        for (const path of paths) {
          await page.goto(localized(locale, path));
          await page.evaluate((size) => {
            document.documentElement.style.fontSize = size;
          }, rootSize);
          expect(await horizontalOverflow(page), path).toBeLessThanOrEqual(0);

          // A tab label must stay inside its own tab, or it would run into its neighbor.
          const spilling = await tabs(page, locale)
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
          await page.goto(localized(locale, `/${space}/wallet`), { waitUntil: 'networkidle' });
          await page.evaluate((size) => {
            document.documentElement.style.fontSize = size;
            const tall = document.createElement('div');
            tall.style.height = '4000px';
            document.querySelector('main')!.append(tall);
            window.scrollTo(0, 2000);
          }, rootSize);
          expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(1000);

          if (space === 'demo') {
            await expect(page.getByTestId('space-badge')).toBeInViewport({ ratio: 1 });
          }
          await expect(tabs(page, locale).getByRole('link').first()).toBeInViewport();

          // What stays on screen must leave most of it to the content.
          const header = (await page.getByRole('banner').boundingBox())!;
          expect(header.height).toBeLessThan(page.viewportSize()!.height * 0.3);
        }
      });
    }

    test('shows the sidebar on desktop and the tab bar elsewhere', async ({ page }) => {
      await page.goto(localized(locale, '/demo/wallet'));
      const box = (await tabs(page, locale).boundingBox())!;
      const viewport = page.viewportSize()!;
      if (isDesktop(page)) {
        // At the start edge: right in Arabic, left in English.
        if (locale === 'ar') expect(box.x + box.width).toBeGreaterThan(viewport.width - 40);
        else expect(box.x).toBeLessThan(40);
      } else {
        // A floating island: near the bottom edge and almost the full width.
        expect(box.y + box.height).toBeGreaterThan(viewport.height - 48);
        expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
        expect(box.width).toBeGreaterThan(viewport.width - 32);
      }
    });
  });
}

test.describe('appearance', () => {
  test('is dark by default, and auto follows the system', async ({ page }) => {
    const background = () =>
      page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/demo/wallet');
    const dark = await background();
    await page.emulateMedia({ colorScheme: 'dark' });
    expect(await background()).toBe(dark);

    await page.evaluate(() => localStorage.setItem('theme', 'auto'));
    await page.emulateMedia({ colorScheme: 'light' });
    await page.reload();
    expect(await background()).not.toBe(dark);
  });

  test('the casino is always night', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/real/casino');
    await expect(page.locator('[data-surface=casino]')).toHaveCount(1);
  });
});
