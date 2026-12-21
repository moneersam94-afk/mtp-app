import { expect, test } from '@playwright/test';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Hex } from 'viem';
import { standInForTurnstile, newEmail, readCode, passWelcome, sql, quote } from './auth-support';
import { localized, locales, messages } from './support';

test.use({ storageState: { cookies: [], origins: [] } });
test.skip(process.env.WEB3_ENABLED !== 'true', 'Web3 gateway UI feature flag');

for (const locale of locales) {
  test(
    'wallet sign-in requires an explicit signed proof and verified email (' + locale + ')',
    async ({ page }) => {
      await standInForTurnstile(page);
      const address = '0x' + 'a'.repeat(40);
      await page.addInitScript(
        ({ address }) => {
          Object.defineProperty(window, 'ethereum', {
            value: {
              request: async ({ method }: { method: string }) => {
                if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [address];
                if (method === 'eth_chainId') return '0x38';
                if (method === 'personal_sign') return '0x' + 'b'.repeat(130);
                throw new Error(method);
              },
            },
          });
        },
        { address },
      );
      const commands: string[] = [];
      await page.route('**/functions/v1/web3-auth', (route) => {
        const headers = {
          'access-control-allow-origin': '*',
          'access-control-allow-headers': '*',
          'access-control-allow-methods': 'POST, OPTIONS',
        };
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        const body = route.request().postDataJSON() as { action: string };
        commands.push(body.action);
        if (body.action === 'challenge')
          return route.fulfill({
            headers,
            json: { status: 'challenge', message: 'test SIWE', nonce: 'nonce', secret: 'secret' },
          });
        return route.fulfill({ headers, json: { status: 'unlinked' } });
      });
      await page.goto(localized(locale, '/sign-up'));
      await page.getByRole('button', { name: messages[locale].web3.signIn, exact: true }).click();
      const button = page.getByRole('button', {
        name: messages[locale].web3.browserWallet,
        exact: true,
      });
      await expect(button).not.toHaveAttribute('aria-disabled', 'true');
      await button.click();
      const request = page.getByRole('button', { name: messages[locale].web3.requestProof });
      await expect(request).toBeEnabled();
      expect(commands).toEqual([]);
      await request.click();
      await expect(
        page.getByText(messages[locale].web3.verifyEmail, { exact: true }),
      ).toBeVisible();
      expect(commands).toEqual(['challenge', 'verify']);
    },
  );
}

for (const locale of locales) {
  test(
    'real SIWE gateway registers and signs into the same verified email account (' + locale + ')',
    async ({ page }) => {
      test.setTimeout(90_000);
      test.skip(process.env.WEB3_LIVE_TESTS !== 'true', 'local Supabase Edge runtime required');
      await standInForTurnstile(page);
      const account = privateKeyToAccount(generatePrivateKey());
      await page.exposeFunction('web3TestSign', (raw: Hex) =>
        account.signMessage({ message: { raw } }),
      );
      await page.addInitScript(
        ({ address }) => {
          Object.defineProperty(window, 'ethereum', {
            value: {
              request: async ({ method, params }: { method: string; params?: string[] }) => {
                if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [address];
                if (method === 'eth_chainId') return '0x38';
                if (method === 'personal_sign')
                  return (
                    window as unknown as { web3TestSign: (value: string) => Promise<string> }
                  ).web3TestSign(params![0]!);
                throw Error(method);
              },
            },
          });
        },
        { address: account.address },
      );
      const copy = messages[locale].web3;
      const email = newEmail('web3');
      await page.goto(localized(locale, '/sign-up'));
      await page.getByRole('button', { name: copy.signIn, exact: true }).click();
      const wallet = page.getByRole('button', { name: copy.browserWallet, exact: true });
      await expect(wallet).not.toHaveAttribute('aria-disabled', 'true');
      await wallet.click();
      await page.getByRole('button', { name: copy.requestProof }).click();
      // The first Edge request may start the Deno runtime and its dependencies on CI.
      await expect(page.getByText(copy.verifyEmail, { exact: true })).toBeVisible({
        timeout: 30_000,
      });
      await page.getByLabel(copy.email, { exact: true }).fill(email);
      const sent = new Date();
      const send = page.getByRole('button', { name: copy.sendCode, exact: true });
      await expect(send).not.toHaveAttribute('aria-disabled', 'true');
      await send.click();
      await page.getByLabel(copy.emailCode, { exact: true }).fill(await readCode(email, sent));
      await page.getByRole('button', { name: copy.verify, exact: true }).click();
      await expect(page.getByText(copy.confirmLink, { exact: true })).toBeVisible();
      await page.getByRole('button', { name: copy.link, exact: true }).click();
      await page.waitForURL((url) => !url.pathname.endsWith('/sign-up'));
      await passWelcome(page, locale);
      const user = sql('select id from auth.users where email=' + quote(email));
      expect(user).toMatch(/^[0-9a-f-]{36}$/i);
      expect(
        sql(
          'select user_id from private.web3_wallets where address=' +
            quote(account.address.toLowerCase()),
        ),
      ).toBe(user);
      await page.context().clearCookies();
      await page.goto(localized(locale, '/sign-in'));
      await page.getByRole('button', { name: copy.signIn, exact: true }).click();
      await expect(wallet).not.toHaveAttribute('aria-disabled', 'true');
      await wallet.click();
      await page.getByRole('button', { name: copy.requestProof }).click();
      await page.waitForURL((url) => !url.pathname.endsWith('/sign-in'));
      await expect(page).toHaveURL(/\/demo\/wallet$/);
      expect(sql('select count(*) from private.web3_sessions where user_id=' + quote(user))).toBe(
        '1',
      );
    },
  );
}
