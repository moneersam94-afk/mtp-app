import { expect, test as setup } from '@playwright/test';

import { newEmail, signInWithEmail, sql, standInForGoogle, STORAGE_STATE } from './auth-support';
import { ADMIN_STORAGE_STATE } from './storage-state';
import { addAuthenticator, userId } from './trade-support';

// One signed-in account for every test that only needs to see the app.
setup('sign in the shared test account', async ({ page, context }) => {
  await standInForGoogle(context);
  await signInWithEmail(page, 'ar', newEmail('shared'));
  await expect(page).toHaveURL(/\/demo\/wallet$/);
  await context.storageState({ path: STORAGE_STATE });
});

// An owner for the Apple audit of the admin screens: the role, then an authenticator, so
// the session has both factors (the admin screens answer "not found" without them).
setup('sign in the audit admin', async ({ page, context }) => {
  setup.setTimeout(120_000);
  await standInForGoogle(context);
  const email = newEmail('audit-admin');
  await signInWithEmail(page, 'ar', email);
  await expect(page).toHaveURL(/\/demo\/wallet$/);
  sql(`insert into public.user_roles (user_id, role_key) values ('${userId(email)}', 'owner')`);
  await addAuthenticator(page, 'ar');
  const closed = await page.goto('/admin/kyc');
  expect(closed?.status()).toBe(200);
  await context.storageState({ path: ADMIN_STORAGE_STATE });
});
