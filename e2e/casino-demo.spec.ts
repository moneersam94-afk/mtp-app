import { expect, test, type Page } from '@playwright/test';

import { addUsdt, parseUsdt, subtractUsdt } from '../src/lib/money';
import { formatUsdt } from '../src/lib/money/format';
import { newEmail, openCasinoDemo, signInWithEmail, standInForGoogle } from './auth-support';
import { attachLight, localized, locales, messages } from './support';

const exact = (amount: string) => formatUsdt(parseUsdt(amount)).text;
const short = (amount: string) => formatUsdt(parseUsdt(amount), 'short').text;

/** Fair play and the history sit folded under the game: open them once. */
async function openMore(page: Page) {
  const more = page.getByTestId('casino-more');
  if ((await more.getAttribute('open')) === null) await more.locator('summary').click();
}

/** A new account meets the age card first: confirm it, then the games appear. */
async function confirmAge(page: Page, button: string) {
  const card = page.getByTestId('casino-age');
  await card.getByRole('button', { name: button, exact: true }).click();
  await expect(card).toBeHidden();
}

for (const locale of locales) {
  const t = messages[locale].casino;

  test.describe(`${locale}: the demo casino`, () => {
    test.use({
      storageState: { cookies: [], origins: [] },
      locale: locale === 'ar' ? 'ar-SA' : 'en-US',
      // The reveals end at once; the motion test below turns them back on.
      contextOptions: { reducedMotion: 'reduce' },
    });

    test('play Crown Roll, change seeds, check the round', async ({ page, context }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      test.setTimeout(120_000);
      await standInForGoogle(context);
      await signInWithEmail(page, locale, newEmail('casino'));
      openCasinoDemo();

      await page.goto(localized(locale, '/demo/casino'));
      await expect(
        page.getByRole('heading', { level: 1, name: messages[locale].screens.demoCasino.title }),
      ).toBeVisible();
      await confirmAge(page, t.safety.age.button);
      const chips = page.getByTestId('casino-chips');
      await expect(chips).toBeVisible();
      const before = parseUsdt((await chips.innerText()).replaceAll(',', ''));

      // The preview follows the pick: 40% pays 2.375 times at the owner's default chance.
      await page.getByLabel(t.roll.bet, { exact: true }).fill('10');
      await expect(page.getByTestId('roll-preview')).toBeVisible();
      await testInfo.attach('casino', {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
      await attachLight(page, (name, options) => testInfo.attach(name, options), 'casino');

      await page.getByRole('button', { name: t.roll.roll, exact: true }).click();
      await expect(page.getByTestId('roll-number')).toBeVisible();
      const payout = parseUsdt(
        (await page.getByTestId('roll-payout').getAttribute('data-payout')) ?? '',
      );
      const after = addUsdt(subtractUsdt(before, parseUsdt('10')), payout);
      await expect(page.getByTestId('roll-chips')).toHaveText(exact(after.toString()));
      await expect(page.getByTestId('casino-chips')).toHaveText(short(after.toString()));
      await testInfo.attach('casino-played', {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
      await openMore(page);
      await expect(page.getByTestId('casino-rounds').getByRole('listitem')).toHaveCount(1);

      // Changing the client seed reveals the server seed of the pair the round used.
      const hash = await page.getByTestId('seed-hash').innerText();
      await page.getByLabel(t.seeds.newClientSeed, { exact: true }).fill('e2e-seed');
      await page.getByRole('button', { name: t.seeds.change, exact: true }).click();
      await expect(page.getByTestId('seed-revealed')).toBeVisible();
      await expect(page.getByTestId('seed-client')).toHaveText('e2e-seed');
      await expect(page.getByTestId('seed-hash')).not.toHaveText(hash);

      // The round checks out in the browser: the hash, the result and the outcome.
      await page
        .getByTestId('casino-rounds')
        .getByRole('link', { name: t.rounds.verify, exact: true })
        .click();
      await expect(
        page.getByRole('heading', { level: 1, name: t.verify.title, exact: true }),
      ).toBeVisible();
      await page.getByRole('button', { name: t.verify.check, exact: true }).click();
      await expect(page.getByTestId('verify-hash')).toHaveAttribute('data-ok', 'true');
      await expect(page.getByTestId('verify-match')).toHaveAttribute('data-ok', 'true');
      await testInfo.attach('casino-verify', {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
    });

    test.describe('with motion', () => {
      test.use({ contextOptions: { reducedMotion: 'no-preference' } });

      test('Crown Roll plays a reveal that can be skipped', async ({ page, context }, testInfo) => {
        test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
        test.setTimeout(120_000);
        await standInForGoogle(context);
        await signInWithEmail(page, locale, newEmail('casino-motion'));
        openCasinoDemo();

        await page.goto(localized(locale, '/demo/casino'));
        await confirmAge(page, t.safety.age.button);
        await page.getByLabel(t.roll.bet, { exact: true }).fill('10');
        const play = page.getByRole('button', { name: t.roll.roll, exact: true });
        await play.click();
        const skip = page.getByRole('button', { name: t.play.skip, exact: true });
        await expect(skip).toBeVisible();
        await skip.click();
        await expect(page.getByTestId('roll-number')).toBeVisible();
        await expect(play).toBeEnabled();
      });
    });

    // The same flow for the two other games: play, check the chips, change seeds, check the round.
    for (const game of ['rise', 'wheel'] as const) {
      test(`play ${game}, change seeds, check the round`, async ({ page, context }, testInfo) => {
        test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
        test.setTimeout(120_000);
        await standInForGoogle(context);
        await signInWithEmail(page, locale, newEmail(`casino-${game}`));
        openCasinoDemo();

        await page.goto(localized(locale, `/demo/casino?game=${game}`));
        await confirmAge(page, t.safety.age.button);
        await expect(page.getByTestId(`game-${game}`)).toHaveAttribute('aria-current', 'page');
        const chips = page.getByTestId('casino-chips');
        await expect(chips).toBeVisible();
        const before = parseUsdt((await chips.innerText()).replaceAll(',', ''));

        await page.getByLabel(t[game].bet, { exact: true }).fill('10');
        await expect(page.getByTestId(`${game}-preview`)).toBeVisible();
        await testInfo.attach(`casino-${game}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: 'image/png',
        });

        await page
          .getByRole('button', { name: game === 'rise' ? t.rise.play : t.wheel.spin })
          .click();
        await expect(page.getByTestId(`${game}-payout`)).toBeVisible();
        const payout = parseUsdt(
          (await page.getByTestId(`${game}-payout`).getAttribute('data-payout')) ?? '',
        );
        const after = addUsdt(subtractUsdt(before, parseUsdt('10')), payout);
        await expect(page.getByTestId(`${game}-chips`)).toHaveText(exact(after.toString()));
        await expect(page.getByTestId('casino-chips')).toHaveText(short(after.toString()));
        await openMore(page);
        await expect(page.getByTestId('casino-rounds').getByRole('listitem')).toHaveCount(1);

        const hash = await page.getByTestId('seed-hash').innerText();
        await page.getByLabel(t.seeds.newClientSeed, { exact: true }).fill('e2e-seed');
        await page.getByRole('button', { name: t.seeds.change, exact: true }).click();
        await expect(page.getByTestId('seed-revealed')).toBeVisible();
        await expect(page.getByTestId('seed-hash')).not.toHaveText(hash);

        await page
          .getByTestId('casino-rounds')
          .getByRole('link', { name: t.rounds.verify, exact: true })
          .click();
        await expect(
          page.getByRole('heading', { level: 1, name: t.verify.title, exact: true }),
        ).toBeVisible();
        await page.getByRole('button', { name: t.verify.check, exact: true }).click();
        await expect(page.getByTestId('verify-hash')).toHaveAttribute('data-ok', 'true');
        await expect(page.getByTestId('verify-match')).toHaveAttribute('data-ok', 'true');
        await testInfo.attach(`casino-${game}-verify`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: 'image/png',
        });
      });
    }

    test('set a session limit, take a break, see the closed casino', async ({
      page,
      context,
    }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      test.setTimeout(120_000);
      await standInForGoogle(context);
      await signInWithEmail(page, locale, newEmail('casino-safety'));
      openCasinoDemo();

      await page.goto(localized(locale, '/demo/casino'));
      await expect(page.getByTestId('casino-age')).toBeVisible();
      await testInfo.attach('casino-age', {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
      await confirmAge(page, t.safety.age.button);

      await page.getByTestId('casino-limits-link').click();
      await expect(
        page.getByRole('heading', { level: 1, name: t.safety.limits.title, exact: true }),
      ).toBeVisible();
      await expect(page.getByTestId('casino-help').getByRole('link')).toHaveCount(3);
      // A first limit has nothing to loosen, so it applies at once.
      const session = page.getByRole('region', { name: t.safety.limits.session.title });
      await session.getByLabel(t.safety.limits.session.minutes, { exact: true }).fill('30');
      await session
        .getByRole('button', { name: t.safety.limits.session.save, exact: true })
        .click();
      await expect(page.getByTestId('limit-session')).toContainText('30');
      await testInfo.attach('casino-limits', {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });

      // A one-day break closes the casino, and nothing on the page ends it early.
      await page.getByTestId('break-P1D').click();
      await page
        .getByRole('alertdialog')
        .getByRole('button', { name: t.safety.limits.break.confirm, exact: true })
        .click();
      await expect(page.getByTestId('casino-locked')).toBeVisible();
      await expect(page.getByRole('button', { name: t.roll.roll, exact: true })).toHaveCount(0);
      await testInfo.attach('casino-locked', {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
    });
  });
}
