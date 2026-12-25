import { expect, test } from '@playwright/test';

import { apiSession, newEmail, newUsername, profileOf, sql } from './auth-support';
import { localized, locales, messages } from './support';
import { userId } from './trade-support';

// The invitation page /r/{code} (task 1.13), for visitors without an account.
test.use({ storageState: { cookies: [], origins: [] } });

/** An account with a chosen name, as its owner would choose it; returns its code and name. */
async function namedInviter(): Promise<{ code: string; name: string }> {
  const email = newEmail('invite');
  await apiSession(email);
  const name = newUsername('inv');
  sql(`do $$ begin
    perform set_config('request.jwt.claims',
      json_build_object('sub', '${userId(email)}', 'role', 'authenticated')::text, true);
    perform public.set_my_username('${name}', gen_random_uuid());
  end $$`);
  return { code: profileOf(email).code, name };
}

for (const locale of locales) {
  const t = messages[locale].landing;
  const auth = messages[locale].auth;

  test.describe(locale, () => {
    test.use({ locale: locale === 'ar' ? 'ar-SA' : 'en-US' });

    test('names the inviter and keeps the code for the sign-up', async ({ page }) => {
      const { code, name } = await namedInviter();
      await page.goto(localized(locale, `/r/${code.toLowerCase()}`));
      const title = t.invite.title.replace('{username}', name);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
      await expect(page).toHaveTitle(title);

      // A look around first: the code waits in its cookie.
      await page.getByRole('link', { name: t.howItWorks }).first().click();
      // The link leaves for the landing page: arrive before going on.
      await expect(page).toHaveURL(/#how$/);
      await page.goto(localized(locale, '/sign-up'));
      await expect(page.getByLabel(auth.signIn.referralCode)).toHaveValue(code);
    });

    test('an unknown code opens the landing page and names nobody', async ({ page }) => {
      await page.goto(localized(locale, '/r/ZZZZZZZZ'));
      await expect(page).toHaveURL(new RegExp(`${locale === 'ar' ? '' : '/en'}/?$`));
      await expect(page.getByRole('heading', { level: 1 })).toContainText(t.headlineAccent);
    });
  });
}
