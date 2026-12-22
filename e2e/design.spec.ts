import { expect, test, type Page } from '@playwright/test';

import { horizontalOverflow, locales, localized, messages, watchProblems } from './support';

const spaceArea = (page: Page, space: 'demo' | 'real') => page.locator(`[data-space=${space}]`);

// Every area of one space resolves the same tokens; the page shows several of each.
const color = (page: Page, token: string, space: 'demo' | 'real') =>
  spaceArea(page, space)
    .first()
    .evaluate((node, name) => {
      const probe = document.createElement('i');
      probe.style.color = `var(--${name})`;
      node.append(probe);
      const value = getComputedStyle(probe).color;
      probe.remove();
      return value;
    }, token);

for (const locale of locales) {
  const t = messages[locale].design;
  const money = messages[locale].money;

  test.describe(locale, () => {
    test.use({ locale: locale === 'ar' ? 'ar-SA' : 'en-US' });

    test.beforeEach(async ({ page }) => {
      // Hydration must finish before the interactive parts are used.
      await page.goto(localized(locale, '/design'), { waitUntil: 'networkidle' });
    });

    test('loads cleanly and fits every width and text size', async ({ page, baseURL }) => {
      const problems = watchProblems(page, baseURL!);
      await page.reload({ waitUntil: 'networkidle' });
      expect(problems).toEqual([]);

      for (const width of [320, 390, 768, 1280]) {
        for (const size of ['100%', '200%']) {
          await page.setViewportSize({ width, height: 844 });
          await page.evaluate((value) => {
            document.documentElement.style.fontSize = value;
          }, size);
          expect(await horizontalOverflow(page), `${width} at ${size}`).toBeLessThanOrEqual(0);
        }
      }
    });

    test('shows amounts exactly, isolated, with a sign and a word', async ({ page }) => {
      const area = spaceArea(page, 'real');
      await expect(area.getByText('2,142.50', { exact: true })).toHaveAttribute('dir', 'ltr');
      await expect(area.getByText('−99,999,999,999,999.999999')).toBeVisible();

      for (const [value, word] of [
        ['+42.50', money.profit],
        ['−30.00', money.loss],
      ] as const) {
        const amount = area.locator('span', { has: page.getByText(value, { exact: true }) }).last();
        await expect(amount).toContainText(word);
        await expect(amount.locator('svg')).toHaveAttribute('aria-hidden', 'true');
      }
    });

    for (const space of ['demo', 'real'] as const) {
      test(`the sheet keeps the ${space} color and returns the focus`, async ({ page }) => {
        const opener = spaceArea(page, space).getByRole('button', { name: t.openSheet });
        await opener.click();
        const sheet = page.getByRole('dialog', { name: t.sheetTitle });
        await expect(sheet).toBeVisible();

        // A confirmation for real money must never look neutral or like the demo. Direction A
        // fills buttons with the space's tint (royal indigo in the real space).
        await expect(sheet.getByRole('button', { name: t.primary })).toHaveCSS(
          'background-color',
          await color(page, 'tint', space),
        );
        await expect(sheet).toContainText(t.sheetText);

        await page.keyboard.press('Escape');
        await expect(sheet).toHaveCount(0);
        await expect(opener).toBeFocused();
      });
    }

    test('the sheet keeps the keyboard inside and closes by its button', async ({
      page,
      browserName,
    }) => {
      test.skip(browserName === 'webkit', 'the engine ignores Tab in this mode');
      await spaceArea(page, 'real').getByRole('button', { name: t.openSheet }).click();
      const sheet = page.getByRole('dialog', { name: t.sheetTitle });
      for (let i = 0; i < 8; i += 1) {
        await page.keyboard.press('Tab');
        expect(await sheet.evaluate((node) => node.contains(document.activeElement))).toBe(true);
      }
      await sheet.getByRole('button', { name: t.close }).click();
      await expect(sheet).toHaveCount(0);
    });

    test('a destructive confirmation starts on cancel', async ({ page }) => {
      const area = spaceArea(page, 'real');
      const opener = area.getByRole('button', { name: t.openConfirm, exact: true });

      await opener.click();
      const dialog = page.getByRole('alertdialog', { name: t.confirmTitle });
      await expect(dialog.getByRole('button', { name: t.cancel })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(dialog).toHaveCount(0);
      await expect(area.getByText(t.confirmed)).toHaveCount(0);

      await opener.click();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(area.getByText(t.confirmed)).toHaveCount(0);

      await opener.click();
      await dialog.getByRole('button', { name: t.confirm }).click();
      await expect(area.getByText(t.confirmed)).toHaveCount(1);
    });

    test('the menu works with the keyboard', async ({ page }) => {
      const area = spaceArea(page, 'demo');
      await area.getByRole('button', { name: t.openMenu }).focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('menuitem', { name: t.copy })).toBeFocused();
      await page.keyboard.press('ArrowDown');
      // The focus moves a moment after the key; a person is never that fast.
      await expect(page.getByRole('menuitem', { name: t.export })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(area.getByText(t.chosen.replace('{choice}', t.export))).toHaveCount(1);
      await expect(page.getByRole('menu')).toHaveCount(0);
    });

    test('tabs follow the reading direction', async ({ page }) => {
      const area = spaceArea(page, 'real');
      await area.getByRole('tab', { name: t.tabAll }).focus();
      await page.keyboard.press(locale === 'ar' ? 'ArrowLeft' : 'ArrowRight');
      await expect(area.getByRole('tab', { name: t.tabDeposits })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(area.getByRole('tabpanel')).toContainText(t.tabDeposits);
    });

    test('a busy button runs once and keeps the focus', async ({ page }) => {
      const area = spaceArea(page, 'real');
      const button = area.getByRole('button', { name: t.startBusy });
      await button.focus();
      for (let i = 0; i < 10; i += 1) await page.keyboard.press('Enter');
      const busy = area.getByRole('button', { name: t.busy });
      await expect(busy).toHaveAttribute('aria-busy', 'true');
      await expect(busy).toHaveAttribute('data-presses', '1');
      await expect(busy).toBeFocused();
    });

    test('fields announce their hint and error', async ({ page }) => {
      const area = spaceArea(page, 'real');
      const [hinted, wrong] = [
        area.getByLabel(t.amountLabel).nth(0),
        area.getByLabel(t.amountLabel).nth(1),
      ];
      await expect(hinted).toHaveAccessibleDescription(t.amountHint);
      await expect(hinted).not.toHaveAttribute('aria-invalid');
      await expect(wrong).toHaveAccessibleDescription(t.amountError);
      await expect(wrong).toHaveAttribute('aria-invalid', 'true');
      await expect(wrong).toHaveAttribute('dir', 'ltr');
    });

    test('the switch is a switch, and shows its state by position', async ({ page }) => {
      const area = spaceArea(page, 'real');
      const toggle = area.getByRole('switch', { name: t.switchLabel }).nth(1);
      // How far the knob has moved toward the end of the line, in pixels.
      const moved = () =>
        toggle.evaluate((node) => {
          const x = Number.parseFloat(getComputedStyle(node, '::before').translate) || 0;
          return getComputedStyle(node).direction === 'rtl' ? -x : x;
        });
      await expect(toggle).not.toBeChecked();
      expect(await moved()).toBeCloseTo(0);
      await area.getByText(t.switchLabel).nth(1).click();
      await expect(toggle).toBeChecked();
      await expect.poll(moved).toBeGreaterThanOrEqual(20);
    });

    test('every target is at least 44 px', async ({ page }) => {
      const small = await page
        .locator(
          'a:visible, button:visible, input:visible, select:visible, textarea:visible, summary:visible',
        )
        .evaluateAll((nodes) =>
          nodes
            .map((node) => {
              // The label of a checkbox, radio or switch is part of its target.
              const target = node.closest('label') ?? node;
              return { text: node.textContent, box: target.getBoundingClientRect() };
            })
            .filter(({ box }) => box.width < 44 || box.height < 44)
            .map(({ text, box }) => `${text}: ${box.width}x${box.height}`),
        );
      expect(small).toEqual([]);
    });
  });
}

test.describe('system settings', () => {
  test('reduced motion removes movement', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/design', { waitUntil: 'networkidle' });
    const scale = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--press-scale'),
    );
    expect(scale.trim()).toBe('1');
    await spaceArea(page, 'real')
      .getByRole('button', { name: messages.ar.design.startBusy })
      .click();
    const moving = await page.evaluate(
      () =>
        document.getAnimations().filter((animation) => animation.playState === 'running').length,
    );
    expect(moving).toBe(0);
  });

  test('more contrast changes the colors', async ({ page }) => {
    await page.goto('/design');
    const before = await color(page, 'text-secondary', 'real');
    await page.emulateMedia({ contrast: 'more' });
    expect(await color(page, 'text-secondary', 'real')).not.toBe(before);
  });

  test('the fonts are our own, self-hosted, and come first', async ({ page }) => {
    await page.goto('/design', { waitUntil: 'networkidle' });
    const fonts = await page.evaluate(async () => {
      await document.fonts.ready;
      return {
        stack: getComputedStyle(document.body).fontFamily,
        faces: [...document.fonts].map(({ family }) => family),
      };
    });
    // Direction A (2026-12-22): IBM Plex Sans Arabic and Readex Pro, never the system font.
    expect(fonts.stack).toMatch(/^"?bodyLatin"?, /);
    expect(fonts.stack).toContain('bodyArabic');
    expect(fonts.stack).not.toMatch(/-apple-system|BlinkMacSystemFont/);
    expect(fonts.faces.join(' ')).not.toMatch(/SF |San Francisco/i);
  });

  test('the app can be installed', async ({ request, page }) => {
    const manifest = await (await request.get('/manifest.webmanifest')).json();
    expect(manifest).toMatchObject({
      start_url: '/',
      display: 'standalone',
      lang: 'ar',
      dir: 'rtl',
    });
    for (const { src } of manifest.icons as { src: string }[]) {
      expect((await request.get(src)).status(), src).toBe(200);
    }
    await page.goto('/demo/wallet');
    await expect(page.locator('link[rel=manifest]')).toHaveCount(1);
    await expect(page.locator('link[rel=apple-touch-icon]')).toHaveCount(1);
    // One color: the app is dark unless the user picks light.
    await expect(page.locator('meta[name=theme-color]')).toHaveCount(1);
  });
});
