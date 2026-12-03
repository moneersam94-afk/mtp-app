import { expect, test as setup } from '@playwright/test';

import { newEmail, signInWithEmail, standInForGoogle, STORAGE_STATE } from './auth-support';

// One signed-in account for every test that only needs to see the app.
setup('sign in the shared test account', async ({ page, context }) => {
  await standInForGoogle(context);
  await signInWithEmail(page, 'ar', newEmail('shared'));
  await expect(page).toHaveURL(/\/demo$/);
  await context.storageState({ path: STORAGE_STATE });
});
