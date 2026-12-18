import { expect, test } from '@playwright/test';

import {
  apiSession,
  newEmail,
  quote,
  signInWithEmail,
  sql,
  standInForGoogle,
} from './auth-support';
import { localized, locales, messages } from './support';
import { addAuthenticator, userId } from './trade-support';

/** A subscriber's ticket, opened through the same database function the app calls. */
async function subscriberTicket(subject: string): Promise<{ user: string; id: string }> {
  const email = newEmail('asker');
  await apiSession(email);
  const user = userId(email);
  sql(`do $$ begin
    perform set_config('request.jwt.claims', json_build_object('sub', '${user}',
      'role', 'authenticated', 'aal', 'aal1')::text, true);
    perform public.open_support_ticket('deposit', ${quote(subject)}, 'My deposit did not arrive.',
      null, null, gen_random_uuid());
  end $$`);
  const id = sql(`select id from public.support_tickets where user_id = '${user}'`);
  expect(id).toMatch(/^\d+$/);
  return { user, id };
}

// Redesign step 10c-2: the team writes a canned reply in both languages, finds the ticket in
// the inbox, answers it with the canned text in the subscriber's language, and closes it.
for (const locale of locales) {
  const t = messages[locale].admin.support;

  test.describe(`${locale}: admin support`, () => {
    test.use({
      storageState: { cookies: [], origins: [] },
      locale: locale === 'ar' ? 'ar-SA' : 'en-US',
    });

    test('canned reply, answer and close a ticket', async ({ page, context }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      test.setTimeout(180_000);
      await standInForGoogle(context);
      const email = newEmail('helper');
      await signInWithEmail(page, locale, email);

      // Without the permission the screens do not exist.
      for (const path of ['', '/replies']) {
        const closed = await page.goto(localized(locale, `/admin/support${path}`));
        expect(closed?.status()).toBe(404);
      }
      sql(`insert into public.user_roles (user_id, role_key) values ('${userId(email)}', 'owner')`);
      await addAuthenticator(page, locale);

      // A canned reply in both languages.
      const unique = email.split('@')[0];
      const title = `E2E ${unique}`;
      await page.goto(localized(locale, '/admin/support/replies'));
      const form = page.getByTestId('admin-canned-form').last();
      await form.getByTestId('canned-title-ar').fill(title);
      await form.getByTestId('canned-title-en').fill(title);
      await form.getByTestId('canned-body-ar').fill('وصل إيداعك وهو في رصيدك الآن.');
      await form.getByTestId('canned-body-en').fill('Your deposit arrived and is in your balance.');
      await form.getByTestId('canned-save').click();
      await expect(page.getByTestId('admin-canned-item').filter({ hasText: title })).toBeVisible();
      expect(
        sql(`select count(*) from public.audit_log where action = 'support.canned_reply.save'
          and after ->> 'title_en' = ${quote(title)}`),
      ).toBe('1');

      // The subscriber's ticket in the inbox.
      const subject = `Deposit ${unique}`;
      const { user, id } = await subscriberTicket(subject);
      await page.goto(localized(locale, '/admin/support'));
      await page.getByTestId('admin-support-row').filter({ hasText: subject }).click();
      await expect(page).toHaveURL(localized(locale, `/admin/support/${id}`));
      await expect(page.getByTestId('admin-support-subscriber')).toBeVisible();

      // The canned text goes in in the subscriber's language (Arabic by default).
      await page.getByTestId('admin-support-canned').selectOption({ label: title });
      await expect(page.getByTestId('admin-support-body')).toHaveValue(
        'وصل إيداعك وهو في رصيدك الآن.',
      );
      await page.getByTestId('admin-support-send').click();
      await expect(page.getByText(t.reply.sent)).toBeVisible({ timeout: 15_000 });
      await expect(
        page.locator('[data-testid="admin-support-message"][data-from="team"]'),
      ).toHaveCount(1);
      expect(sql(`select status from public.support_tickets where id = ${id}`)).toBe('waiting_you');
      expect(
        sql(`select count(*) from public.notification_outbox
          where user_id = '${user}' and event = 'support.replied'`),
      ).toBe('1');

      await page.getByTestId('admin-support-close').click();
      await expect(page.getByText(t.reply.closed)).toBeVisible({ timeout: 15_000 });
      expect(sql(`select status from public.support_tickets where id = ${id}`)).toBe('closed');
      expect(
        sql(`select count(*) from public.audit_log where action = 'support.close'
          and target_id = '${id}'`),
      ).toBe('1');
    });
  });
}
