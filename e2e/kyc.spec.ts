import { expect, test, type Page } from '@playwright/test';

import {
  clientOfPage,
  freshCode,
  newEmail,
  signInWithEmail,
  sql,
  standInForGoogle,
} from './auth-support';
import { localized, locales, messages } from './support';
import { addAuthenticator, userId } from './trade-support';

// The smallest valid PNG: one transparent pixel.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const picture = (name: string) => ({ name, mimeType: 'image/png', buffer: PNG });

for (const locale of locales) {
  const f = messages[locale].identity.form;
  const k = messages[locale].admin.kyc;
  const appCode = messages[locale].admin.trades.appCode;

  /** The user's own form, filled as a person would, then sent. */
  async function sendDocuments(page: Page) {
    await page.goto(localized(locale, '/account/settings/identity'));
    await page.getByLabel(f.documentTypes.national_id, { exact: true }).check();
    await page.getByLabel(f.fullName, { exact: true }).fill('  Test   Person ');
    await page.getByLabel(f.birthDay, { exact: true }).fill('3');
    await page.getByLabel(f.birthMonth, { exact: true }).fill('2');
    await page.getByLabel(f.birthYear, { exact: true }).fill('1990');
    await page.getByLabel(f.country, { exact: true }).selectOption('SA');
    await page.getByLabel(f.idNumber, { exact: true }).fill('ab-12 3456');
    await page.getByTestId('identity-file-front').setInputFiles(picture('front.png'));
    await page.getByTestId('identity-file-back').setInputFiles(picture('back.png'));
    await page.getByTestId('identity-file-selfie').setInputFiles(picture('selfie.png'));
    await page.getByTestId('identity-submit').click();
    await expect(page.getByTestId('identity-status')).toHaveAttribute('data-status', 'in_review', {
      timeout: 15_000,
    });
  }

  test.describe(`${locale}: identity verification`, () => {
    test.use({
      storageState: { cookies: [], origins: [] },
      locale: locale === 'ar' ? 'ar-SA' : 'en-US',
    });

    test('send, reject with a reason, send again, approve, revoke', async ({
      page,
      context,
      browser,
    }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      // Long: two actions wait for a new authenticator code.
      test.setTimeout(300_000);

      // The user: the withdrawal screen points to the identity screen.
      await standInForGoogle(context);
      const email = newEmail('kyc');
      await signInWithEmail(page, locale, email);
      await expect(page).toHaveURL(new RegExp(`${localized(locale, '/demo/wallet')}$`));
      const user = userId(email);
      await page.goto(localized(locale, '/real/wallet/withdraw'));
      await page.getByTestId('kyc-link').click();
      await expect(page).toHaveURL(
        new RegExp(`${localized(locale, '/account/settings/identity')}$`),
      );
      await expect(page.getByTestId('identity-status')).toHaveAttribute(
        'data-status',
        'unverified',
      );

      // Nothing is sent while a field is wrong.
      await page.getByTestId('identity-submit').click();
      await expect(page.getByText(f.errors.full_name)).toBeVisible();
      await expect(page.getByText(f.fileErrors.missing).first()).toBeVisible();

      await sendDocuments(page);
      const first = sql(
        `select id from public.kyc_submissions where user_id = '${user}' and status = 'in_review'`,
      );
      expect(
        sql(`select full_name || '|' || id_number_last4 || '|' || country
          from public.kyc_submissions where id = ${first}`),
      ).toBe('Test Person|3456|SA');
      expect(
        sql(`select string_agg(kind, ',' order by kind) from public.kyc_documents
          where submission_id = ${first}`),
      ).toBe('back,front,selfie');

      // The user cannot read the files back.
      const path = sql(
        `select object_path from public.kyc_documents where submission_id = ${first} and kind = 'front'`,
      );
      const asUser = (await clientOfPage(context)).storage.from('kyc-documents');
      expect((await asUser.download(path)).error).not.toBeNull();
      expect((await asUser.createSignedUrl(path, 60)).error).not.toBeNull();

      // The admin, in another browser.
      const adminContext = await browser.newContext({
        storageState: { cookies: [], origins: [] },
        locale: locale === 'ar' ? 'ar-SA' : 'en-US',
      });
      await standInForGoogle(adminContext);
      const admin = await adminContext.newPage();
      const adminEmail = newEmail('kyc-admin');
      await signInWithEmail(admin, locale, adminEmail);
      await expect(admin).toHaveURL(new RegExp(`${localized(locale, '/demo/wallet')}$`));
      const closed = await admin.goto(localized(locale, '/admin/kyc'));
      expect(closed?.status()).toBe(404);
      sql(
        `insert into public.user_roles (user_id, role_key) values ('${userId(adminEmail)}', 'owner')`,
      );
      const totp = await addAuthenticator(admin, locale);

      // Opening a file is recorded, then shown.
      await admin.goto(localized(locale, '/admin/kyc'));
      const card = admin.locator(`[data-testid="admin-kyc"][data-id="${first}"]`);
      await expect(card).toContainText('Test Person');
      await expect(card).toContainText('3456');
      const front = card.locator('[data-testid="kyc-document"][data-kind="front"]');
      await front.getByRole('button').click();
      const link = front.getByTestId('kyc-document-link');
      await expect(link).toBeVisible({ timeout: 15_000 });
      await expect(front.getByRole('img')).toBeVisible();
      expect((await admin.request.get((await link.getAttribute('href'))!)).status()).toBe(200);
      expect(
        sql(`select count(*) from public.kyc_document_views v
          join public.kyc_documents d on d.id = v.document_id where d.submission_id = ${first}`),
      ).toBe('1');
      expect(
        sql(`select count(*) from public.audit_log
          where action = 'kyc.open_document' and target_id = '${first}'`),
      ).toBe('1');

      // Rejected, with a reason the user reads.
      const reject = card.getByTestId('kyc-reject');
      await reject.getByLabel(k.reason, { exact: true }).fill('The photo is blurred');
      await reject.getByRole('button', { name: k.reject.button }).click();
      await expect(card).toHaveCount(0, { timeout: 15_000 });
      await page.reload();
      await expect(page.getByTestId('identity-status')).toHaveAttribute('data-status', 'rejected');
      await expect(page.getByTestId('identity-reason')).toHaveText('The photo is blurred');

      // Sent again, then approved with a fresh code.
      await sendDocuments(page);
      const second = sql(
        `select id from public.kyc_submissions where user_id = '${user}' and status = 'in_review'`,
      );
      await admin.reload();
      const approve = admin
        .locator(`[data-testid="admin-kyc"][data-id="${second}"]`)
        .getByTestId('kyc-approve');
      await approve.getByLabel(appCode, { exact: true }).fill(await freshCode(totp));
      await approve.getByRole('button', { name: k.approve.button }).click();
      await expect(admin.locator(`[data-testid="admin-kyc"][data-id="${second}"]`)).toHaveCount(0, {
        timeout: 15_000,
      });
      expect(sql(`select status from public.kyc_status where user_id = '${user}'`)).toBe(
        'approved',
      );
      await page.reload();
      await expect(page.getByTestId('identity-status')).toHaveAttribute('data-status', 'approved');

      // Revoked: withdrawals stop, and the user reads why.
      await admin.goto(localized(locale, '/admin/kyc?status=approved'));
      const revoke = admin
        .locator(`[data-testid="admin-kyc"][data-id="${second}"]`)
        .getByTestId('kyc-revoke');
      // The code first: by the time it is ready the screen has long taken over the fields, so
      // the reason typed next is not lost.
      const revokeCode = await freshCode(totp);
      const reason = revoke.getByLabel(k.reason, { exact: true });
      await reason.fill('The document is forged');
      await revoke.getByLabel(appCode, { exact: true }).fill(revokeCode);
      await expect(reason).toHaveValue('The document is forged');
      await revoke.getByRole('button', { name: k.revoke.button }).click();
      await expect(admin.locator(`[data-testid="admin-kyc"][data-id="${second}"]`)).toHaveCount(0, {
        timeout: 15_000,
      });
      expect(
        sql(`select count(*) from public.notification_outbox
          where user_id = '${user}' and event in ('kyc.rejected', 'kyc.approved', 'kyc.revoked')`),
      ).toBe('3');
      await page.reload();
      await expect(page.getByTestId('identity-status')).toHaveAttribute('data-status', 'revoked');
      await expect(page.getByTestId('identity-reason')).toHaveText('The document is forged');
      await adminContext.close();
    });
  });
}
