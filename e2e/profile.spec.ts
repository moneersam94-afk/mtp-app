import { expect, test } from '@playwright/test';

import {
  apiSession,
  newEmail,
  newUsername,
  signInWithEmail,
  sql,
  standInForGoogle,
} from './auth-support';
import { localized, locales, messages } from './support';
import { userId } from './trade-support';

// The smallest valid PNG: one transparent pixel.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

/** Gives another account a name, as that account would, so the name is taken. */
async function takenName(): Promise<string> {
  const email = newEmail('taken');
  await apiSession(email);
  const name = newUsername('taken');
  sql(`do $$ begin
    perform set_config('request.jwt.claims',
      json_build_object('sub', '${userId(email)}', 'role', 'authenticated')::text, true);
    perform public.set_my_username('${name}', gen_random_uuid());
  end $$`);
  return name;
}

for (const locale of locales) {
  const t = messages[locale].profile;

  test.describe(`${locale}: username and picture`, () => {
    test.use({
      storageState: { cookies: [], origins: [] },
      locale: locale === 'ar' ? 'ar-SA' : 'en-US',
    });

    test('choose a name first, change it once, then wait', async ({ page, context }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      await standInForGoogle(context);
      const email = newEmail('username');
      await signInWithEmail(page, locale, email, { stopAtWelcome: true });
      await expect(page).toHaveURL(new RegExp(`${localized(locale, '/welcome')}\\?next=`));

      // Every other page leads here first, and back to itself after.
      await page.goto(localized(locale, '/real/wallet'));
      await expect(page).toHaveURL(new RegExp(`${localized(locale, '/welcome')}\\?next=`));
      await expect(page.getByRole('heading', { name: t.welcome.title })).toBeVisible();

      const field = page.getByRole('textbox', { name: t.username.label, exact: true });
      const status = page.getByTestId('username-status');
      await field.fill('ab-c');
      await expect(status).toHaveAttribute('data-status', 'invalid');
      await field.fill(`x_admin_${Date.now().toString(36)}`.slice(0, 20));
      await expect(status).toHaveAttribute('data-status', 'reserved');
      await field.fill(await takenName());
      await expect(status).toHaveAttribute('data-status', 'taken');
      await page.getByRole('button', { name: t.welcome.submit }).click();
      await expect(page.getByText(t.username.errors.taken)).toBeVisible();

      // Typed in capitals, kept in lowercase.
      const first = newUsername('first');
      await field.fill(first.toUpperCase());
      await expect(status).toHaveAttribute('data-status', 'available');
      await page.getByRole('button', { name: t.welcome.submit }).click();
      await expect(page).toHaveURL(new RegExp(`${localized(locale, '/real/wallet')}$`));
      await expect(page.getByTestId('avatar-initial').first()).toHaveText('F');

      // The first choice is not counted: one change is open.
      await page.goto(localized(locale, '/account/settings/profile'));
      await expect(page.getByTestId('profile-username')).toHaveText(first);
      await expect(page.getByText(t.page.canChange)).toBeVisible();
      const second = newUsername('second');
      await field.fill(second);
      await expect(status).toHaveAttribute('data-status', 'available');
      await page.getByTestId('username-submit').click();
      await expect(page.getByText(t.page.saved)).toBeVisible();
      await expect(page.getByTestId('profile-username')).toHaveText(second);
      await expect(page.getByTestId('profile-next-change')).toBeVisible();

      // The old name stays this account's: it reads as its own, not as free.
      await field.fill(first);
      await expect(status).toHaveAttribute('data-status', 'yours');

      // A second change waits for the period.
      await field.fill(newUsername('third'));
      await page.getByTestId('username-submit').click();
      const [before] = t.username.errors.too_soon_at.split('{time}');
      // Inside the form: Next.js keeps a route announcer with the same role on every page.
      await expect(page.getByTestId('username-form').getByRole('alert')).toContainText(
        before!.trim(),
      );
      const user = userId(email);
      expect(sql(`select username from public.profiles where id = '${user}'`)).toBe(second);
      expect(sql(`select count(*) from public.username_changes where user_id = '${user}'`)).toBe(
        '2',
      );
    });

    test('appearing in the landing activity list is a choice, off until ticked', async ({
      page,
      context,
      browser,
    }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      await standInForGoogle(context);
      const email = newEmail('activity');
      await signInWithEmail(page, locale, email, { stopAtWelcome: true });
      const choice = page.getByTestId('activity-choice');
      await expect(choice).not.toBeChecked();
      await choice.check();
      const name = newUsername('shown');
      await page.getByRole('textbox', { name: t.username.label, exact: true }).fill(name);
      await expect(page.getByTestId('username-status')).toHaveAttribute('data-status', 'available');
      await page.getByRole('button', { name: t.welcome.submit }).click();
      await expect(page).not.toHaveURL(/\/welcome/);
      const user = userId(email);
      expect(sql(`select show_in_activity from public.profiles where id = '${user}'`)).toBe('t');

      // A visitor sees the name, and nothing but the name and the kind of event.
      const visitor = await browser.newContext({
        storageState: { cookies: [], origins: [] },
        locale: locale === 'ar' ? 'ar-SA' : 'en-US',
      });
      const landing = await visitor.newPage();
      await landing.goto(localized(locale, '/'));
      const entry = landing
        .getByTestId('recent-activity')
        .getByRole('listitem')
        .filter({
          hasText: `@${name}`,
        });
      await expect(entry).toContainText(messages[locale].landing.activity.joined);

      // Turned off in settings, the name leaves the list.
      await page.goto(localized(locale, '/account/settings/profile'));
      const toggle = page.getByTestId('activity-switch');
      await expect(toggle).toBeChecked();
      await toggle.uncheck();
      await expect
        .poll(() => sql(`select show_in_activity from public.profiles where id = '${user}'`))
        .toBe('f');
      await landing.reload();
      await expect(landing.getByText(`@${name}`)).toHaveCount(0);
      await visitor.close();
    });

    test('a picture is cut, kept, replaced and removed', async ({ page, context }, testInfo) => {
      test.skip(testInfo.project.name === 'mobile-chromium', 'covered by the other two projects');
      await standInForGoogle(context);
      const email = newEmail('picture');
      await signInWithEmail(page, locale, email);
      const user = userId(email);
      const stored = () =>
        sql(`select count(*) from storage.objects
          where bucket_id = 'avatars' and name like '${user}/%'`);
      const path = () =>
        sql(`select coalesce(avatar_path, '') from public.profiles where id = '${user}'`);

      await page.goto(localized(locale, '/account/settings/profile'));
      const file = page.getByTestId('avatar-file');

      // Only pictures are taken.
      await file.setInputFiles({
        name: 'notes.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('x'),
      });
      await expect(page.getByText(t.picture.errors.type)).toBeVisible();

      await file.setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: PNG });
      await expect(page.getByText(t.picture.saved)).toBeVisible();
      await expect(page.getByTestId('avatar-image').first()).toBeVisible();
      const firstPath = path();
      expect(firstPath).toMatch(new RegExp(`^${user}/[0-9a-f-]{36}\\.webp$`));
      expect(stored()).toBe('1');

      // Drawn again: a square WebP of 512 pixels, served from the public bucket.
      const image = page.getByTestId('avatar-image').last();
      const src = await image.getAttribute('src');
      const response = await page.request.get(src!);
      expect(response.headers()['content-type']).toBe('image/webp');
      // The browser may load the picture a moment later (lazy loading), so wait for it.
      await expect
        .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
        .toBe(512);

      // A new picture replaces the old file.
      await file.setInputFiles({ name: 'again.png', mimeType: 'image/png', buffer: PNG });
      await expect.poll(path).not.toBe(firstPath);
      await expect.poll(stored).toBe('1');

      await page.getByTestId('avatar-remove').click();
      await expect(page.getByText(t.picture.removed)).toBeVisible();
      await expect.poll(path).toBe('');
      await expect.poll(stored).toBe('0');
      await expect(page.getByTestId('avatar-initial').first()).toBeVisible();
    });
  });
}
