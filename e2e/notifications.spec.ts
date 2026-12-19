import { expect, test } from '@playwright/test';

import { newEmail, signInWithEmail, sql, standInForGoogle } from './auth-support';
import { localized, locales, messages } from './support';
import { userId } from './trade-support';

function newTrade(createdBy: string, prefix: string) {
  const code = `${prefix}${Date.now().toString(36).toUpperCase()}`.slice(0, 12);
  return sql(`insert into public.trades (instrument, code, entry_opens_at, entry_closes_at, cap,
      min_per_user, max_per_user, stop_loss_level, max_loss_percent, allow_auto, created_by)
    values ('XAU/USD', '${code}', now() - interval '1 minute', now() + interval '1 day', 1000,
      10, 500, 1950.5, 5, false, '${createdBy}')
    returning id`);
}

const delivered = (user: string, tradeId: string) =>
  sql(`select count(*) from public.notifications
    where user_id = '${user}' and event = 'trade.new' and payload->>'trade_id' = '${tradeId}'`);

// Task 1.10a: a notification reaches the bell and the center live, is marked read, and a
// muted category stops arriving while security and money stay on.
for (const locale of locales) {
  const t = messages[locale].notifications;

  test.describe(`${locale}: notifications`, () => {
    test.use({
      storageState: { cookies: [], origins: [] },
      locale: locale === 'ar' ? 'ar-SA' : 'en-US',
    });

    test('arrive live, are read, and can be muted', async ({ page, context }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      test.setTimeout(120_000);

      await standInForGoogle(context);
      const email = newEmail('notifications');
      await signInWithEmail(page, locale, email);
      const me = userId(email);
      // The language the account reads the app in is saved for email and push.
      await expect
        .poll(() => sql(`select language from public.profiles where id = '${me}'`))
        .toBe(locale);

      // Waits for the live connection to be ready, so the next notification is not missed.
      const subscribed = new Promise<void>((resolve) => {
        page.on('websocket', (socket) => {
          if (!socket.url().includes('/realtime/')) return;
          socket.on('framereceived', ({ payload }) => {
            if (String(payload).includes('Subscribed to PostgreSQL')) resolve();
          });
        });
      });
      await page.goto(localized(locale, '/account/notifications'));
      const bell = page.getByTestId('notification-bell');
      await expect(bell).toBeVisible();
      await subscribed;

      // New trades made by other tests reach this account too, so the bell is checked
      // against the account's own unread count in the database, not a fixed number.
      const unread = () =>
        Number(
          sql(
            `select count(*) from public.notifications where user_id = '${me}' and read_at is null`,
          ),
        );
      const bellFollowsDatabase = () =>
        expect
          .poll(
            async () => {
              const [shown] = await bell.getByTestId('unread-count').allTextContents();
              const expected = unread();
              return (shown ?? '0') === (expected > 99 ? '99+' : String(expected));
            },
            { timeout: 15_000 },
          )
          .toBe(true);

      // A deposit is credited while the page is open: the bell and the list follow at once.
      sql(`insert into public.notification_outbox (user_id, event, payload, dedupe_key)
        values ('${me}', 'deposit.credited', '{"amount": "1250.5"}', 'e2e-deposit-${me}')`);
      await expect(bell.getByTestId('unread-count')).toBeVisible({ timeout: 15_000 });
      await bellFollowsDatabase();
      const item = page.locator('[data-testid="notification"][data-event="deposit.credited"]');
      await expect(item).toContainText(t.events.deposit.credited.title);
      await expect(item).toContainText('1,250.50');
      await expect(item).toHaveAttribute('data-read', 'false');

      // The money filter keeps it; the trades filter does not.
      await page.locator('[data-testid="notification-filter"][data-category="trades"]').click();
      await expect(page).toHaveURL(/category=trades/);
      await expect(item).toHaveCount(0);
      await page.locator('[data-testid="notification-filter"][data-category="money"]').click();
      await expect(item).toBeVisible();

      await item.getByTestId('mark-read').click();
      await expect(item).toHaveAttribute('data-read', 'true');
      await bellFollowsDatabase();
      expect(
        sql(`select count(*) from public.notifications where user_id = '${me}' and read_at is null
          and event = 'deposit.credited'`),
      ).toBe('0');

      // The list's last refresh may still be landing; WebKit counts it as a navigation.
      await expect(async () => {
        await page.goto(localized(locale, '/account/settings/notifications'));
      }).toPass({ timeout: 15_000 });
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.preferences.title);
      if (testInfo.project.name === 'mobile-webkit') {
        await expect(page.getByText(t.preferences.installShare)).toBeVisible();
      }

      // A new trade reaches everyone, until trades are muted in the app. It is made on this
      // screen: on the center it refreshes the list, and that can cut a navigation short.
      const first = newTrade(me, 'N');
      await expect.poll(() => delivered(me, first)).toBe('1');
      const security = page.locator(
        '[data-testid="preference-switch"][data-category="security"][data-channel="in_app"]',
      );
      await expect(security).toBeChecked();
      await expect(security).toBeDisabled();
      const tradeEmail = page.locator(
        '[data-testid="preference-switch"][data-category="trades"][data-channel="email"]',
      );
      await expect(tradeEmail).toBeEnabled();
      await expect(tradeEmail).not.toBeChecked();
      await tradeEmail.check();
      await expect
        .poll(() =>
          sql(`select enabled from public.notification_preferences
        where user_id = '${me}' and category = 'trades' and channel = 'email'`),
        )
        .toBe('t');
      await expect(
        page.locator(
          '[data-testid="preference-switch"][data-category="trades"][data-channel="push"]',
        ),
      ).toBeEnabled();
      const trades = page.locator(
        '[data-testid="preference-switch"][data-category="trades"][data-channel="in_app"]',
      );
      await expect(trades).toBeChecked();
      await trades.uncheck();
      await expect
        .poll(() =>
          sql(`select enabled from public.notification_preferences
            where user_id = '${me}' and category = 'trades' and channel = 'in_app'`),
        )
        .toBe('f');
      const quiet = page.getByLabel(t.preferences.quietHours);
      await quiet.check();
      await page.getByLabel(t.preferences.quietStart).fill('22:00');
      await page.getByLabel(t.preferences.quietEnd).fill('07:00');
      await page.getByLabel(t.preferences.dailyDigest).check();
      await page.getByLabel(t.preferences.digestTime).fill('12:00');
      await page.getByRole('button', { name: t.preferences.saveSchedule }).click();
      await expect(page.getByRole('status').filter({ hasText: t.preferences.saved })).toBeVisible();
      // The choices are kept.
      await page.reload();
      await expect(page.getByLabel(t.preferences.quietHours)).toBeChecked();
      await expect(page.getByLabel(t.preferences.quietStart)).toHaveValue('22:00');
      await expect(page.getByLabel(t.preferences.digestTime)).toHaveValue('12:00');
      await expect(trades).not.toBeChecked();

      const second = newTrade(me, 'M');
      expect(delivered(me, second)).toBe('0');
    });
  });
}
