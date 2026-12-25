import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { expect, test, type Locator } from '@playwright/test';

import {
  apiSession,
  freshCode,
  newEmail,
  signInWithEmail,
  sql,
  standInForGoogle,
} from './auth-support';
import { localized, locales, messages } from './support';
import { addAuthenticator, userId } from './trade-support';

const hex = (bytes: number) => `0x${randomBytes(bytes).toString('hex')}`;

/** Waits for the action to finish: its message, or the form's own error (shown in full). */
async function settled(done: Locator, form: Locator) {
  const refused = form.getByRole('alert');
  await expect(done.or(refused)).toBeVisible({ timeout: 15_000 });
  expect(await refused.allInnerTexts()).toEqual([]);
}

/** A subscriber with an approved address, approved KYC, 100 USDT and a waiting withdrawal of 20. */
async function waitingWithdrawal(address: string): Promise<{ user: string; id: string }> {
  const email = newEmail('payee');
  await apiSession(email);
  const user = userId(email);
  sql(`insert into public.kyc_status (user_id, status) values ('${user}', 'approved')`);
  sql(`insert into public.withdrawal_addresses (user_id, address, status, is_change, request_id,
      created_at, email_confirmed_at, reviewed_at)
    values ('${user}', '${address}', 'approved', false, gen_random_uuid(),
      now() - interval '2 hours', now() - interval '2 hours', now() - interval '2 hours')`);
  sql(`select private.post_transaction('deposit', 'e2e-payee-${user}', jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', '100'),
    jsonb_build_object('account', private.ledger_account('available', '${user}'), 'amount', '-100')))`);
  // The user's own request and email code, through the same database functions.
  sql(`do $$ declare new_id bigint; begin
    perform set_config('request.jwt.claims', json_build_object('sub', '${user}', 'role', 'authenticated',
      'aal', 'aal2', 'amr', json_build_array(json_build_object('method', 'totp',
      'timestamp', extract(epoch from now())::bigint)))::text, true);
    new_id := public.request_withdrawal('20', gen_random_uuid());
    perform public.confirm_email_code('withdrawal', new_id, (
      select o.payload ->> 'code' from public.notification_outbox o
      join public.email_challenges c on o.dedupe_key = 'email-code:' || c.id
      where c.purpose = 'withdrawal' and c.target_id = new_id));
  end $$`);
  const id = sql(
    `select id from public.withdrawals where user_id = '${user}' and status = 'pending'`,
  );
  expect(id).toMatch(/^\d+$/);
  return { user, id };
}

for (const locale of locales) {
  const t = messages[locale].admin;
  const w = t.withdrawals;

  test.describe(`${locale}: admin withdrawals`, () => {
    test.use({
      storageState: { cookies: [], origins: [] },
      locale: locale === 'ar' ? 'ar-SA' : 'en-US',
    });

    test('approve, batch, download, record the TxID, confirmed on chain', async ({
      page,
      context,
    }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      // Long: each action waits for a new authenticator code.
      test.setTimeout(300_000);
      await standInForGoogle(context);
      const email = newEmail('payer');
      await signInWithEmail(page, locale, email);
      await expect(page).toHaveURL(new RegExp(`${localized(locale, '/demo/wallet')}$`));

      // Without the permission the screens do not exist.
      for (const path of ['', '/addresses', '/controls']) {
        const closed = await page.goto(localized(locale, `/admin/withdrawals${path}`));
        expect(closed?.status()).toBe(404);
      }
      sql(`insert into public.user_roles (user_id, role_key) values ('${userId(email)}', 'owner')`);
      const totp = await addAuthenticator(page, locale);

      // A sending address, registered on the controls screen.
      const sender = hex(20);
      await page.goto(localized(locale, '/admin/withdrawals/controls'));
      const senders = page.getByRole('region', { name: w.controls.senders.title });
      await senders.getByLabel(w.controls.senders.address, { exact: true }).fill(sender);
      await senders.getByLabel(w.controls.senders.label, { exact: true }).fill('E2E payout');
      await senders.getByLabel(t.trades.appCode, { exact: true }).fill(await freshCode(totp));
      await senders.getByRole('button', { name: w.controls.senders.add }).click();
      await settled(senders.getByText(w.controls.senders.added), senders);
      expect(sql(`select label from public.withdrawal_senders where address = '${sender}'`)).toBe(
        'E2E payout',
      );

      // The minimum deposit. One run changes it, because every run shares the setting.
      const minimum = page.getByRole('region', { name: w.controls.minimum.title });
      await minimum.getByLabel(w.controls.minimum.amount, { exact: true }).fill('1.0000001');
      await minimum.getByRole('button', { name: w.controls.minimum.submit }).click();
      await expect(minimum.getByText(w.controls.minimum.amountError)).toBeVisible();
      if (locale === 'ar' && !test.info().project.name.includes('mobile')) {
        await minimum.getByLabel(w.controls.minimum.amount, { exact: true }).fill('0');
        await minimum.getByLabel(t.trades.reason, { exact: true }).fill('E2E no minimum');
        await minimum.getByLabel(t.trades.appCode, { exact: true }).fill(await freshCode(totp));
        await minimum.getByRole('button', { name: w.controls.minimum.submit }).click();
        await settled(minimum.getByText(w.controls.minimum.saved), minimum);
        await expect(minimum.getByTestId('minimum-deposit')).toHaveText(w.controls.minimum.none);

        // Pausing all withdrawals. The database must accept the click, but a real pause would
        // break the tests running beside this one, so the value is turned back on its way.
        const sent: unknown[] = [];
        await page.route('**/rest/v1/rpc/set_settings', async (route) => {
          const body = route.request().postDataJSON() as { p_changes: { value: unknown }[] };
          sent.push(...body.p_changes.map((change) => change.value));
          body.p_changes = body.p_changes.map((change) => ({ ...change, value: false }));
          await route.continue({ postData: body });
        });
        const pause = page.getByRole('region', { name: w.controls.pause.title });
        await pause.getByLabel(t.trades.reason, { exact: true }).fill('E2E pause');
        await pause.getByLabel(t.trades.appCode, { exact: true }).fill(await freshCode(totp));
        await pause.getByRole('button', { name: w.controls.pause.pause }).click();
        await settled(pause.getByText(w.controls.pause.paused), pause);
        expect(sent).toEqual([true]);
        await page.unroute('**/rest/v1/rpc/set_settings');
      }

      const address = hex(20);
      const { user, id } = await waitingWithdrawal(address);

      // Approve.
      await page.goto(localized(locale, '/admin/withdrawals'));
      const review = page.getByRole('region', { name: w.review.title });
      const card = review.locator(`[data-testid="admin-withdrawal"][data-id="${id}"]`);
      await expect(card.getByTestId('admin-withdrawal-net')).toContainText('19.2');
      await card.getByLabel(w.review.select.replace('{id}', id), { exact: true }).check();
      await review.getByLabel(t.trades.appCode, { exact: true }).fill(await freshCode(totp));
      await review.getByTestId('approve-withdrawals').click();
      await expect(
        page.locator(`[data-testid="admin-withdrawal"][data-id="${id}"][data-status="approved"]`),
      ).toBeVisible({ timeout: 15_000 });

      // Batch.
      const batch = page.getByRole('region', { name: w.batch.title });
      await batch
        .locator(`[data-testid="admin-withdrawal"][data-id="${id}"]`)
        .getByLabel(w.review.select.replace('{id}', id), { exact: true })
        .check();
      await batch
        .getByLabel(t.trades.appCode, { exact: true })
        .first()
        .fill(await freshCode(totp));
      await batch.getByTestId('make-batch').click();
      await expect(
        page.locator(`[data-testid="admin-withdrawal"][data-id="${id}"][data-status="in_batch"]`),
      ).toBeVisible({ timeout: 15_000 });
      const batchId = sql(`select batch_id from public.withdrawals where id = ${id}`);

      // The file, exactly as the wallet tool will read it: its sha256 is the fingerprint shown.
      const batches = page.getByRole('region', { name: w.batches.title });
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        batches.getByRole('button', { name: w.batches.download.replace('{id}', batchId) }).click(),
      ]);
      expect(download.suggestedFilename()).toBe(`withdrawals-batch-${batchId}.csv`);
      const file = readFileSync(await download.path(), 'utf8');
      expect(file).toBe(`batch,withdrawal,to,amount_usdt\n${batchId},${id},${address},19.200000\n`);
      const fingerprint = createHash('sha256').update(file).digest('hex');
      expect(sql(`select fingerprint from public.withdrawal_batches where id = ${batchId}`)).toBe(
        fingerprint,
      );
      await expect(
        batches.getByRole('row').filter({ hasText: w.batches.download.replace('{id}', batchId) }),
      ).toContainText((fingerprint.slice(0, 16).match(/.{4}/g) ?? []).join(' '));

      // The TxID, from the results file the tool writes.
      const tx = hex(32);
      const txids = page.getByRole('region', { name: w.txids.title });
      await txids.getByTestId('txid-text').fill(`withdrawal,tx_hash\n${id},${tx}\n`);
      await expect(txids.getByTestId('txid-preview')).toBeVisible();
      await txids.getByLabel(t.trades.appCode, { exact: true }).fill(await freshCode(totp));
      await txids.getByTestId('record-txids').click();
      await expect(
        page.locator(`[data-testid="admin-withdrawal"][data-id="${id}"][data-status="broadcast"]`),
      ).toBeVisible({ timeout: 15_000 });

      // The chain watcher sees the transfer (its RPC side is tested apart) and books it.
      expect(
        sql(`select public.record_withdrawal_check(${id}, '${tx}', 'sent', '1000', '${sender}',
          '${address}', '19.2', null)`),
      ).toBe('sent');
      const balance = (account: string, owner = user) =>
        sql(`select balance from public.ledger_accounts
          where id = private.ledger_account('${account}', '${owner}')`);
      expect(balance('available')).toBe('80.000000');
      expect(balance('pending_withdrawal')).toBe('0.000000');
      expect(
        sql(`select count(*) from public.notification_outbox
          where user_id = '${user}' and event in ('withdrawal.approved', 'withdrawal.sent')`),
      ).toBe('2');
      await page.reload();
      await expect(page.locator(`[data-testid="admin-withdrawal"][data-id="${id}"]`)).toHaveCount(
        0,
      );

      // Nothing waits on the address screen for this user.
      await page.goto(localized(locale, '/admin/withdrawals/addresses'));
      await expect(page.getByRole('heading', { level: 1, name: w.addresses.title })).toBeVisible();
    });
  });
}
