import { readFileSync } from 'node:fs';

import { expect, test, type Page } from '@playwright/test';

import {
  apiSession,
  clientOfPage,
  expectSendable,
  freshCode,
  newEmail,
  openSignIn,
  openTrades,
  quote,
  readCode,
  signInWithEmail,
  sql,
  standInForGoogle,
  standInForTurnstile,
} from './auth-support';
import { localized, locales, messages } from './support';
import { addAuthenticator, exact, localInput, userId } from './trade-support';

// The smallest valid PNG: one transparent pixel.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

for (const locale of locales) {
  const s = messages[locale].admin.subscribers;
  const trades = messages[locale].trades;
  const appCode = messages[locale].admin.trades.appCode;

  /** Signs in with a code sent to the address, without a password. */
  const signInWithCode = async (page: Page, email: string) => {
    const t = messages[locale].auth.signIn;
    await standInForTurnstile(page);
    await openSignIn(page, locale);
    await page.getByRole('button', { name: t.useCode }).click();
    await expectSendable(page, t.sendCode);
    await page.getByLabel(t.email).fill(email);
    const since = new Date(Date.now() - 1000);
    await page.getByRole('button', { name: t.sendCode }).click();
    await page.getByLabel(t.code, { exact: true }).fill(await readCode(email, since));
    await page.getByRole('button', { name: t.verify }).click();
  };

  test.describe(`${locale}: subscribers`, () => {
    test.use({
      storageState: { cookies: [], origins: [] },
      locale: locale === 'ar' ? 'ar-SA' : 'en-US',
    });

    test('find, open, suspend, lift, remove a picture', async ({
      page,
      context,
      browser,
    }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      // Long: two actions wait for a new authenticator code.
      test.setTimeout(300_000);
      openTrades();

      // The subscriber: some money and a picture.
      await standInForGoogle(context);
      const email = newEmail('subscriber');
      await signInWithEmail(page, locale, email);
      const user = userId(email);
      const username = sql(`select username from public.profiles where id = '${user}'`);
      sql(`select private.post_transaction('deposit', 'e2e-subscriber-dep-${user}', jsonb_build_array(
        jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', '100'),
        jsonb_build_object('account', private.ledger_account('available', '${user}'), 'amount', '-100')))`);
      await page.goto(localized(locale, '/account/settings/profile'));
      await page
        .getByTestId('avatar-file')
        .setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: PNG });
      await expect(page.getByText(messages[locale].profile.picture.saved)).toBeVisible();
      const picture = sql(`select avatar_path from public.profiles where id = '${user}'`);

      // The admin, in another browser. Without the role, the screen does not exist.
      const adminContext = await browser.newContext({
        storageState: { cookies: [], origins: [] },
        locale: locale === 'ar' ? 'ar-SA' : 'en-US',
      });
      await standInForGoogle(adminContext);
      const admin = await adminContext.newPage();
      const adminEmail = newEmail('subscribers-admin');
      await signInWithEmail(admin, locale, adminEmail);
      expect((await admin.goto(localized(locale, '/admin/subscribers')))?.status()).toBe(404);
      sql(
        `insert into public.user_roles (user_id, role_key) values ('${userId(adminEmail)}', 'owner')`,
      );
      const totp = await addAuthenticator(admin, locale);
      const code = `S${Date.now().toString(36).toUpperCase()}`.slice(0, 12);
      sql(`insert into public.trades (instrument, code, entry_opens_at, entry_closes_at, cap,
          min_per_user, max_per_user, stop_loss_level, max_loss_percent, allow_auto, created_by)
        values ('XAU/USD', '${code}', now() - interval '1 minute', now() + interval '1 day', 1000,
          10, 500, 1950.5, 5, true, '${userId(adminEmail)}')`);

      // Searching: too short is not sent; the start of the username finds the account.
      await admin.goto(localized(locale, '/admin/subscribers'));
      const search = admin.getByTestId('subscriber-search');
      await search.getByLabel(s.searchLabel).fill('ab');
      await search.getByRole('button', { name: s.search }).click();
      await expect(admin.getByText(s.short)).toBeVisible();
      await search.getByLabel(s.searchLabel).fill(username.slice(0, -2).toUpperCase());
      await search.getByRole('button', { name: s.search }).click();
      const result = admin.locator(`[data-testid="subscriber-result"][data-id="${user}"]`);
      await expect(result).toContainText(email);
      await result.click();

      // The profile: opening it is recorded.
      const profile = admin.getByTestId('subscriber-profile');
      await expect(profile).toHaveAttribute('data-id', user);
      await expect(admin.getByTestId('subscriber-name')).toHaveText(username);
      await expect(admin.getByTestId('subscriber-balance-available')).toHaveText(exact('100'));
      await expect(admin.getByTestId('subscriber-no-flags')).toBeVisible();
      expect(
        sql(`select count(*) from public.audit_log
          where action = 'subscriber.open' and target_id = '${user}'`),
      ).toBe('1');

      // Suspended for two days, with an internal reason and a fresh code.
      const suspend = admin.getByTestId('suspend-form');
      await suspend.getByLabel(s.suspension.reason).fill('Shared account under review');
      await suspend.getByLabel(s.suspension.endsAt).fill(localInput(48));
      await suspend.getByLabel(appCode, { exact: true }).fill(await freshCode(totp));
      await suspend.getByRole('button', { name: s.suspension.suspend }).click();
      await expect(admin.getByText(s.done.suspended)).toBeVisible({ timeout: 15_000 });
      await expect(admin.getByTestId('subscriber-suspended')).toBeVisible();
      await expect(admin.getByTestId('suspension-end')).toBeVisible();
      expect(
        sql(`select count(*) from public.notification_outbox
          where user_id = '${user}' and event = 'account.suspended'`),
      ).toBe('1');

      // The subscriber sees a general notice and the end, never the reason; a join is refused.
      await page.goto(localized(locale, '/real/trades'));
      await expect(page.getByText(trades.status.suspendedTitle)).toBeVisible();
      await expect(page.getByTestId('suspended-until')).toBeVisible();
      await expect(page.getByText('Shared account under review')).toHaveCount(0);
      const asUser = await clientOfPage(context);
      const refused = await asUser.rpc('join_trade', {
        p_code: code,
        p_amount: '20',
        p_request_id: crypto.randomUUID(),
      });
      expect(refused.error?.hint).toBe('suspended');

      // Lifted: a reason and a fresh code. Joining works again.
      const lift = admin.getByTestId('lift-form');
      await lift.getByLabel(s.suspension.liftReason).fill('Reviewed, all clear');
      await lift.getByLabel(appCode, { exact: true }).fill(await freshCode(totp));
      await lift.getByRole('button', { name: s.suspension.lift }).click();
      await expect(admin.getByText(s.done.lifted)).toBeVisible({ timeout: 15_000 });
      await expect(admin.getByTestId('subscriber-not-suspended')).toBeVisible();
      await expect(admin.getByTestId('suspension-history')).toContainText('Reviewed, all clear');
      await page.reload();
      await expect(page.getByText(trades.status.suspendedTitle)).toHaveCount(0);
      const joined = await asUser.rpc('join_trade', {
        p_code: code,
        p_amount: '20',
        p_request_id: crypto.randomUUID(),
      });
      expect(joined.error).toBeNull();

      // The balance: 30 taken back into platform revenue, with a reason the subscriber reads.
      const adjust = admin.getByTestId('adjust-balance-form');
      await adjust.getByTestId('adjust-direction-debit').check();
      await adjust.getByTestId('adjust-amount').fill('30');
      await adjust.getByTestId('adjust-counter-platform_revenue').check();
      await adjust.getByLabel(s.adjust.reason).fill('Duplicate credit');
      await adjust.getByLabel(appCode, { exact: true }).fill(await freshCode(totp));
      await adjust.getByRole('button', { name: s.adjust.submit }).click();
      await expect(admin.getByText(s.done.adjusted)).toBeVisible({ timeout: 15_000 });
      await expect(admin.getByTestId('subscriber-balance-available')).toHaveText(exact('50'));
      await expect(admin.getByTestId('balance-adjustments')).toContainText('Duplicate credit');
      expect(
        sql(`select payload->>'amount' from public.notification_outbox
          where user_id = '${user}' and event = 'account.balance_adjusted'`),
      ).toBe('30.000000');

      // The picture is taken down, and its file deleted.
      const remove = admin.getByTestId('remove-picture-form');
      await remove.getByLabel(s.picture.reason).fill('Not a suitable picture');
      await remove.getByRole('button', { name: s.picture.remove }).click();
      await expect(admin.getByText(s.done.pictureRemoved)).toBeVisible({ timeout: 15_000 });
      await expect(admin.getByTestId('subscriber-no-picture')).toBeVisible();
      expect(
        sql(`select coalesce(avatar_path, '') from public.profiles where id = '${user}'`),
      ).toBe('');
      await expect
        .poll(() =>
          sql(`select count(*) from storage.objects
            where bucket_id = 'avatars' and name = '${picture}'`),
        )
        .toBe('0');
      expect(
        sql(`select string_agg(action, ',' order by id) from public.audit_log
          where target_id = '${user}' and action like 'subscriber.%' and action <> 'subscriber.open'`),
      ).toBe(
        'subscriber.suspend,subscriber.lift_suspension,subscriber.balance_adjusted,subscriber.remove_avatar',
      );
      await adminContext.close();
    });

    // Not run locally (no database or Playwright here): written against the same helpers.
    test('freeze, lift, sign out everywhere', async ({ page, context, browser }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      test.setTimeout(300_000);
      openTrades();

      await standInForGoogle(context);
      const email = newEmail('frozen');
      await signInWithEmail(page, locale, email);
      const user = userId(email);

      const adminContext = await browser.newContext({
        storageState: { cookies: [], origins: [] },
        locale: locale === 'ar' ? 'ar-SA' : 'en-US',
      });
      await standInForGoogle(adminContext);
      const admin = await adminContext.newPage();
      const adminEmail = newEmail('freeze-admin');
      await signInWithEmail(admin, locale, adminEmail);
      sql(
        `insert into public.user_roles (user_id, role_key) values ('${userId(adminEmail)}', 'owner')`,
      );
      const totp = await addAuthenticator(admin, locale);
      const under = locale === 'en';
      if (under) {
        sql(`insert into public.user_suspensions (user_id, request_id, reason, created_by)
          values ('${user}', gen_random_uuid(), 'Shared account', '${userId(adminEmail)}')`);
      }
      await admin.goto(localized(locale, `/admin/subscribers/${user}`));

      // Frozen: the profile says so, and the subscriber's browser is sent to the notice. In
      // English the account was already suspended from trades, which outlives the freeze.
      const suspend = admin.getByTestId('suspend-form');
      if (under) await expect(suspend.getByText(s.suspension.freezeOver)).toBeVisible();
      else await suspend.getByTestId('suspension-kind-freeze').check();
      await suspend.getByLabel(s.suspension.reason).fill('Account under review');
      await suspend.getByLabel(appCode, { exact: true }).fill(await freshCode(totp));
      await suspend.getByRole('button', { name: s.suspension.freeze }).click();
      await expect(admin.getByText(s.done.frozen)).toBeVisible({ timeout: 15_000 });
      await expect(admin.getByTestId('subscriber-suspended')).toHaveText(s.frozenTag);
      await expect(admin.getByTestId('suspension-scope')).toHaveText(
        under
          ? [s.suspension.scopes.full, s.suspension.scopes.trading]
          : [s.suspension.scopes.full],
      );
      // The app asks the standing at most once a minute per browser; drop that mark.
      await context.clearCookies({ name: 'mtp-standing' });
      await page.goto(localized(locale, '/real/trades'));
      await expect(page).toHaveURL(/\/suspended/);
      await expect(page.getByTestId('suspended-title')).toBeVisible();
      await expect(page.getByText('Account under review')).toHaveCount(0);

      // Lifted: the profile is back to normal, once the suspension under it is lifted too.
      const lift = admin.getByTestId('lift-form');
      const liftOne = async () => {
        await lift.getByLabel(s.suspension.liftReason).fill('Reviewed, all clear');
        await lift.getByLabel(appCode, { exact: true }).fill(await freshCode(totp));
        await lift.getByRole('button', { name: s.suspension.lift }).click();
        await expect(admin.getByText(s.done.lifted)).toBeVisible({ timeout: 15_000 });
      };
      await liftOne();
      if (under) {
        await expect(admin.getByTestId('subscriber-suspended')).toHaveText(s.suspendedTag);
        await liftOne();
      }
      await expect(admin.getByTestId('subscriber-not-suspended')).toBeVisible();
      // Signing in works again after the lift.
      await signInWithEmail(page, locale, email);

      // Signed out everywhere: recorded, and the subscriber's session is gone.
      const signOut = admin.getByTestId('sign-out-form');
      await signOut.getByLabel(s.sessions.reason).fill('Lost phone');
      await signOut.getByLabel(appCode, { exact: true }).fill(await freshCode(totp));
      await signOut.getByRole('button', { name: s.sessions.signOut }).click();
      await expect(admin.getByText(s.done.signedOut)).toBeVisible({ timeout: 15_000 });
      await expect(admin.getByTestId('account-actions')).toContainText('Lost phone');
      await context.clearCookies({ name: 'mtp-standing' });
      await page.goto(localized(locale, '/real/trades'));
      await expect(page).toHaveURL(/sign-in/);
      await adminContext.close();
    });

    test("close an account at the subscriber's request, reopen it, close it again", async ({
      page,
      context,
      browser,
    }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      test.setTimeout(360_000);
      const auth = messages[locale].auth;

      await standInForGoogle(context);
      const email = newEmail('closing');
      await signInWithEmail(page, locale, email);
      const user = userId(email);

      const adminContext = await browser.newContext({
        storageState: { cookies: [], origins: [] },
        locale: locale === 'ar' ? 'ar-SA' : 'en-US',
      });
      await standInForGoogle(adminContext);
      const admin = await adminContext.newPage();
      const adminEmail = newEmail('close-admin');
      await signInWithEmail(admin, locale, adminEmail);
      sql(
        `insert into public.user_roles (user_id, role_key) values ('${userId(adminEmail)}', 'owner')`,
      );
      const totp = await addAuthenticator(admin, locale);
      const newTicket = () =>
        sql(`insert into public.support_tickets (user_id, request_id, category, subject)
        values ('${user}', gen_random_uuid(), 'account', 'Please close my account') returning id`);
      await admin.goto(localized(locale, `/admin/subscribers/${user}`));

      // Next.js keeps an empty alert for its route announcer: only alerts with text count.
      const refusal = admin.getByRole('alert').filter({ hasText: /\S/ });
      const close = async (reason: string) => {
        const form = admin.getByTestId('close-account-form');
        await expect(form.getByRole('button', { name: s.close.submit })).toBeEnabled();
        await form.getByLabel(s.address.ticket).fill(newTicket());
        await form.getByLabel(s.close.reason).fill(reason);
        await form.getByLabel(appCode, { exact: true }).fill(await freshCode(totp));
        await form.getByRole('button', { name: s.close.submit }).click();
        // The success message passes once the refreshed page puts the closure's record in the
        // form's place, so either counts; the reload checks the record. On a refusal, fail with
        // what the screen said.
        await expect(
          admin.getByText(s.done.closed).or(admin.getByTestId('account-closure')).or(refusal),
        ).toBeVisible({ timeout: 15_000 });
        expect(await refusal.allInnerTexts()).toEqual([]);
        await admin.reload();
        await expect(admin.getByTestId('subscriber-closed')).toHaveText(s.closedTag);
        await expect(admin.getByTestId('account-closure')).toContainText(reason);
      };

      // Closed on the subscriber's ticket: recorded on the profile, the address removed. The form
      // says first that unpaid prizes are lost.
      await expect(admin.getByTestId('close-account-form')).toContainText(s.close.prizesLost);
      await close('Asked in their ticket');
      expect(sql(`select coalesce(email, 'none') from auth.users where id = '${user}'`)).toBe(
        'none',
      );
      expect(
        sql(`select count(*) from public.notification_outbox
          where user_id = '${user}' and event = 'account.closed'`),
      ).toBe('1');

      // The subscriber's browser is signed out.
      await context.clearCookies({ name: 'mtp-standing' });
      await page.goto(localized(locale, '/real/trades'));
      await expect(page).toHaveURL(/sign-in/);

      // Money that reaches the account while it is closed shows with the closure.
      const book = (key: string, amount: number) =>
        sql(`select private.post_transaction('deposit', 'e2e-closed-${key}-${user}', jsonb_build_array(
          jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', '${amount}'),
          jsonb_build_object('account', private.ledger_account('available', '${user}'), 'amount', '${-amount}')))`);
      await expect(admin.getByTestId('closure-balance')).toHaveCount(0);
      book('in', 12);
      await admin.reload();
      await expect(admin.getByTestId('closure-balance')).toContainText('12');
      // Out again, so the account can be closed a second time below.
      book('out', -12);
      await admin.reload();
      await expect(admin.getByTestId('closure-balance')).toHaveCount(0);

      // Reopened with a new email: the emailed code opens the same account.
      const returned = newEmail('returned');
      const reopen = admin.getByTestId('reopen-account-form');
      await expect(reopen.getByRole('button', { name: s.close.reopen.submit })).toBeEnabled();
      await reopen.getByLabel(s.security.email.label).fill(returned);
      await reopen.getByLabel(s.close.reason).fill('Asked to come back');
      await reopen.getByLabel(appCode, { exact: true }).fill(await freshCode(totp));
      await reopen.getByRole('button', { name: s.close.reopen.submit }).click();
      await expect(
        admin.getByText(s.done.reopened).or(admin.getByTestId('close-account-form')).or(refusal),
      ).toBeVisible({ timeout: 15_000 });
      expect(await refusal.allInnerTexts()).toEqual([]);
      await admin.reload();
      await expect(admin.getByTestId('subscriber-closed')).toHaveCount(0);
      await expect(admin.getByTestId('account-actions')).toContainText('Asked to come back');
      await signInWithCode(page, returned);
      await expect(page.getByRole('heading', { name: auth.password.setTitle })).toBeVisible();
      expect(sql(`select count(*) from auth.sessions where user_id = '${user}'`)).toBe('1');

      // And closed a second time.
      await close('Asked once more');
      expect(sql(`select count(*) from auth.sessions where user_id = '${user}'`)).toBe('0');
      expect(sql(`select count(*) from public.account_closures where user_id = '${user}'`)).toBe(
        '2',
      );
      await adminContext.close();
    });

    test('unlink the wallet and Google; the emailed code still opens the account', async ({
      page,
      context,
      browser,
    }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      test.setTimeout(300_000);
      const auth = messages[locale].auth;

      // An account as Google alone makes it (no email sign-in, no password), with a wallet.
      const email = newEmail('google-only');
      await apiSession(email);
      const user = userId(email);
      const wallet = `0x${user.replaceAll('-', '')}00000000`;
      sql(`delete from auth.identities where user_id = '${user}'`);
      sql(`update auth.users set encrypted_password = '' where id = '${user}'`);
      sql(`insert into auth.identities
          (provider_id, user_id, identity_data, provider, created_at, updated_at)
        values ('google-${user}', '${user}',
          jsonb_build_object('sub', 'google-${user}', 'email', ${quote(email)}), 'google', now(), now())`);
      sql(`insert into private.web3_wallets (user_id, address) values ('${user}', '${wallet}')`);

      const adminContext = await browser.newContext({
        storageState: { cookies: [], origins: [] },
        locale: locale === 'ar' ? 'ar-SA' : 'en-US',
      });
      await standInForGoogle(adminContext);
      const admin = await adminContext.newPage();
      const adminEmail = newEmail('unlink-admin');
      await signInWithEmail(admin, locale, adminEmail);
      sql(
        `insert into public.user_roles (user_id, role_key) values ('${userId(adminEmail)}', 'owner')`,
      );
      const totp = await addAuthenticator(admin, locale);
      await admin.goto(localized(locale, `/admin/subscribers/${user}`));

      const state = admin.getByTestId('security-state');
      await expect(state).toContainText(email);
      await expect(state).toContainText(`${wallet.slice(0, 6)}…${wallet.slice(-4)}`);
      await expect(state).toContainText(s.security.passwordOff);

      // Another email leaves this Google able to sign in, and the form says so.
      const change = admin.getByTestId('change-email-form');
      await expect(change.getByRole('button', { name: s.security.email.button })).toBeEnabled();
      await change.getByLabel(s.security.email.label).fill(newEmail('elsewhere'));
      await expect(change.getByTestId('google-stays')).toContainText(email);

      for (const method of ['wallet', 'google'] as const) {
        const { button } = s.security.unlink[method];
        const form = admin.getByTestId(`unlink-${method}-form`);
        await form.getByLabel(s.security.reason).fill(`Asked to unlink ${method}, ticket 9`);
        await form.getByLabel(appCode, { exact: true }).fill(await freshCode(totp));
        await form.getByRole('button', { name: button }).click();
        await expect(admin.getByText(s.done[`${method}Unlinked`])).toBeVisible({ timeout: 15_000 });
        await expect(form).toHaveCount(0);
      }
      await expect(state).toContainText(s.security.googleNone);
      await expect(state).toContainText(s.security.walletNone);
      await expect(admin.getByTestId('account-actions')).toContainText(
        s.sessions.actions.unlink_google,
      );
      await adminContext.close();

      // The way in that is left really works; the account then chooses a password.
      await standInForGoogle(context);
      await signInWithCode(page, email);
      await expect(page.getByRole('heading', { name: auth.password.setTitle })).toBeVisible();
      expect(sql(`select count(*) from auth.sessions where user_id = '${user}'`)).toBe('1');
    });

    test('change the username, the email and the withdrawal address', async ({
      page,
      context,
      browser,
    }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      test.setTimeout(300_000);

      await standInForGoogle(context);
      const email = newEmail('moved');
      await signInWithEmail(page, locale, email);
      const user = userId(email);

      const adminContext = await browser.newContext({
        storageState: { cookies: [], origins: [] },
        locale: locale === 'ar' ? 'ar-SA' : 'en-US',
      });
      await standInForGoogle(adminContext);
      const admin = await adminContext.newPage();
      const adminEmail = newEmail('security-admin');
      await signInWithEmail(admin, locale, adminEmail);
      sql(
        `insert into public.user_roles (user_id, role_key) values ('${userId(adminEmail)}', 'owner')`,
      );
      const totp = await addAuthenticator(admin, locale);
      await admin.goto(localized(locale, `/admin/subscribers/${user}`));

      // A new username: shown on the profile, the subscriber is told.
      const name = `${locale}x${Date.now().toString(36)}`;
      const rename = admin.getByTestId('change-username-form');
      // Pressed with nothing filled in, the form says so. This also waits until the page runs.
      await rename.getByRole('button', { name: s.security.username.button }).click();
      await expect(rename.getByRole('alert')).toHaveText(s.errors.usernameInvalid);
      await rename.getByLabel(s.security.username.label).fill(name);
      await rename.getByLabel(s.security.reason).fill('Rude name, ticket 7');
      await rename.getByLabel(appCode, { exact: true }).fill(await freshCode(totp));
      await rename.getByRole('button', { name: s.security.username.button }).click();
      // On a refusal, fail with what the screen said. Only alerts with text: Next.js keeps an
      // empty one for its route announcer.
      const refusal = admin.getByRole('alert').filter({ hasText: /\S/ });
      await expect(admin.getByText(s.done.usernameChanged).or(refusal)).toBeVisible({
        timeout: 15_000,
      });
      expect(await refusal.allInnerTexts()).toEqual([]);
      await admin.reload();
      await expect(admin.getByText(name).first()).toBeVisible();

      // A new email: recorded, both addresses told, withdrawals held.
      const moved = newEmail('moved-to');
      const change = admin.getByTestId('change-email-form');
      await expect(change.getByRole('button', { name: s.security.email.button })).toBeEnabled();
      await change.getByLabel(s.security.email.label).fill(moved);
      await change.getByLabel(s.security.reason).fill('Lost mailbox, ticket 8');
      await change.getByLabel(appCode, { exact: true }).fill(await freshCode(totp));
      await change.getByRole('button', { name: s.security.email.button }).click();
      await expect(admin.getByText(s.done.emailChanged)).toBeVisible({ timeout: 15_000 });
      await admin.reload();
      await expect(admin.getByTestId('account-actions')).toContainText(
        s.sessions.actions.change_email,
      );
      await expect(admin.getByTestId('withdrawals-held')).toBeVisible();
      expect(sql(`select email from auth.users where id = '${user}'`)).toBe(moved.toLowerCase());
      expect(
        sql(`select count(*) from public.notification_outbox
          where user_id = '${user}' and event in ('account.email_changed', 'account.email_changed_old')`),
      ).toBe('2');

      // A withdrawal address set on the subscriber's own ticket: approved, marked, told.
      const ticket =
        sql(`insert into public.support_tickets (user_id, request_id, category, subject)
        values ('${user}', gen_random_uuid(), 'withdrawal', 'Lost my wallet') returning id`);
      const wallet = `0x${'7e'.repeat(20)}`;
      const setAddress = admin.getByTestId('set-address-form');
      await expect(setAddress.getByRole('button', { name: s.address.set.button })).toBeEnabled();
      await setAddress.getByLabel(s.address.set.address).fill(wallet);
      await setAddress.getByLabel(s.address.ticket).fill(ticket);
      await setAddress.getByLabel(s.address.reason).fill('Lost wallet, checked by video call');
      await setAddress.getByLabel(appCode, { exact: true }).fill(await freshCode(totp));
      await setAddress.getByRole('button', { name: s.address.set.button }).click();
      await expect(admin.getByText(s.done.addressSet)).toBeVisible({ timeout: 15_000 });
      await admin.reload();
      await expect(admin.getByTestId('withdrawal-address')).toContainText(wallet);
      await expect(admin.getByTestId('withdrawal-address')).toContainText(s.address.setByAdmin);
      expect(
        sql(`select count(*) from public.notification_outbox
          where user_id = '${user}' and event = 'withdrawal.address_set'`),
      ).toBe('1');

      // A message in English only: kept on the profile, sent to the subscriber, audited.
      const message = admin.getByTestId('message-form');
      await message.getByLabel(s.messages.titleEn).fill('About your wallet');
      await message.getByLabel(s.messages.bodyEn).fill('Your new address works in two days.');
      await message.getByRole('button', { name: s.messages.send }).click();
      await expect(admin.getByText(s.done.messageSent)).toBeVisible({ timeout: 15_000 });
      await expect(admin.getByTestId('subscriber-messages')).toContainText('About your wallet');
      expect(
        sql(`select payload ->> 'title' from public.notification_outbox
          where user_id = '${user}' and event = 'account.message'`),
      ).toBe('About your wallet');
      await admin.reload();
      await expect(admin.getByRole('table', { name: s.sections.audit })).toContainText(
        'subscriber.message',
      );

      // The list, filtered: the account is active, not frozen.
      const search = `q=${encodeURIComponent(moved)}`;
      await admin.goto(localized(locale, `/admin/subscribers?${search}&state=active`));
      await expect(
        admin.locator(`[data-testid="subscriber-result"][data-id="${user}"]`),
      ).toBeVisible();
      await admin.goto(localized(locale, `/admin/subscribers?${search}&state=frozen`));
      await expect(admin.getByText(s.empty)).toBeVisible();

      // The export: a fresh code, a CSV file with the account, recorded.
      await admin.goto(localized(locale, `/admin/subscribers?${search}`));
      await admin.getByText(s.export.title).click();
      const exporting = admin.getByTestId('export-form');
      await exporting.getByLabel(appCode, { exact: true }).fill(await freshCode(totp));
      const [download] = await Promise.all([
        admin.waitForEvent('download'),
        exporting.getByRole('button', { name: s.export.button }).click(),
      ]);
      const file = await download.path();
      expect(readFileSync(file, 'utf8')).toContain(moved.toLowerCase());
      expect(
        sql(`select after ->> 'rows' from public.audit_log
          where action = 'subscriber.export' and actor_id = '${userId(adminEmail)}'`),
      ).toBe('1');
      await adminContext.close();
    });
  });
}
