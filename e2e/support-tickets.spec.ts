import { expect, test } from '@playwright/test';

import { newEmail, signInWithEmail, sql, standInForGoogle } from './auth-support';
import { localized, locales, messages } from './support';
import { userId } from './trade-support';

// Redesign step 10c-1: a subscriber opens a ticket with a picture, sees it in the list, the
// team's reply changes its state, closing it works, and writing again opens it again. The
// account is new for each run, so the daily and open-ticket limits never collide.
for (const locale of locales) {
  const t = messages[locale].support;

  test.describe(`${locale}: support tickets`, () => {
    test.use({
      storageState: { cookies: [], origins: [] },
      locale: locale === 'ar' ? 'ar-SA' : 'en-US',
    });

    test('open, reply, close and reopen a ticket', async ({ page, context }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      test.setTimeout(120_000);

      await standInForGoogle(context);
      const email = newEmail('support');
      await signInWithEmail(page, locale, email);
      const me = userId(email);

      await page.goto(localized(locale, '/account/support'));
      await expect(page.getByTestId('support-response')).toBeVisible();
      await page.getByTestId('support-new-link').click();
      await expect(page).toHaveURL(localized(locale, '/account/support/new'));

      await page.getByRole('radio', { name: t.categories.deposit, exact: true }).check();
      await page.getByTestId('support-subject').fill('Deposit not credited');
      await page.getByTestId('support-body').fill('I sent 25 USDT an hour ago.');
      await page.getByTestId('support-files').setInputFiles({
        name: 'receipt.png',
        mimeType: 'image/png',
        // A 1x1 transparent PNG.
        buffer: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
          'base64',
        ),
      });
      await page.getByTestId('support-send').click();

      await expect(page).toHaveURL(/\/account\/support\/\d+$/);
      const ticket = new URL(page.url()).pathname.split('/').at(-1)!;
      await expect(page.getByTestId('ticket-status')).toHaveAttribute('data-status', 'waiting_us');
      await expect(page.getByTestId('support-message')).toHaveCount(1);
      await expect(
        page.getByTestId('support-message').getByRole('link', { name: new RegExp(t.ticket.file) }),
      ).toHaveCount(1);
      expect(
        sql(`select count(*) from public.support_attachments a
          join public.support_messages m on m.id = a.message_id
          where m.ticket_id = ${ticket}`),
      ).toBe('1');

      // The team's reply, written straight into the tables until the admin inbox (step 10c-2).
      sql(`insert into public.support_messages (ticket_id, author_id, from_staff, body, request_id)
          values (${ticket}, '${me}', true, 'We are checking it.', gen_random_uuid());
        update public.support_tickets set status = 'waiting_you', updated_at = now()
          where id = ${ticket};`);
      await page.reload();
      await expect(page.getByTestId('ticket-status')).toHaveAttribute('data-status', 'waiting_you');
      await expect(page.locator('[data-testid="support-message"][data-from="team"]')).toHaveCount(
        1,
      );

      await page.getByTestId('support-close').click();
      await expect(page.getByTestId('ticket-status')).toHaveAttribute('data-status', 'closed');
      await expect(page.getByTestId('support-close')).toHaveCount(0);

      await page.getByTestId('support-reply-body').fill('It arrived now, thank you.');
      await page.getByTestId('support-reply-send').click();
      await expect(page.getByTestId('ticket-status')).toHaveAttribute('data-status', 'waiting_us');
      await expect(page.getByTestId('support-message')).toHaveCount(3);

      await page.goto(localized(locale, '/account/support'));
      await expect(page.getByTestId('support-ticket-row')).toHaveCount(1);
    });

    test('the close-account screen asks through a ticket', async ({ page, context }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      await standInForGoogle(context);
      await signInWithEmail(page, locale, newEmail('support-close'));

      await page.goto(localized(locale, '/account/settings/close-account'));
      await page.getByTestId('close-account-request').click();
      await expect(page.getByTestId('support-subject')).toHaveValue(t.new.closeSubject);
      await expect(
        page.getByRole('radio', { name: t.categories.account, exact: true }),
      ).toBeChecked();
    });
  });
}
