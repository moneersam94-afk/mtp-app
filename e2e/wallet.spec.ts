import { expect, test } from '@playwright/test';

import { localized, locales, messages } from './support';

// Deposits stay closed until every setting they need has a value (task 0.5), which is the
// case in CI: the wallet says so, and shows no address anyone could send money to.
for (const locale of locales) {
  test(`${locale}: the wallet gives no deposit address while deposits are closed`, async ({
    page,
  }) => {
    const t = messages[locale].wallet.deposit;
    await page.goto(localized(locale, '/real/wallet'));
    await expect(page.getByRole('heading', { level: 2, name: t.title })).toBeVisible();
    await expect(page.getByText(t.closed)).toBeVisible();
    await expect(page.getByTestId('deposit-address')).toHaveCount(0);
  });
}
