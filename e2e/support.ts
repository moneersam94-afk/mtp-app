import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

import type { Page } from '@playwright/test';

import type arMessages from '../messages/ar.json';
import { routing, type Locale } from '../src/i18n/routing';
import { screens, type Screen } from '../src/lib/navigation';
import { priceFeedOrigin } from '../src/lib/prices/binance';

const load = (locale: Locale) =>
  JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')) as typeof arMessages;

export const messages: Record<Locale, typeof arMessages> = { ar: load('ar'), en: load('en') };
export const locales = routing.locales;

export const localized = (locale: Locale, path: string) => (locale === 'ar' ? path : `/en${path}`);

/**
 * The Trading tab's screens share one heading, the tab's name, with their sections under it
 * (redesign step 5); the browser tab still names the screen.
 */
const tradingHeaderScreens: readonly Screen[] = [
  'demoTrades',
  'demoTrading',
  'demoCompetition',
  'realTrades',
  'realTrading',
];

export const allPages = (locale: Locale): { path: string; title: string; heading?: string }[] => [
  ...(Object.keys(screens) as Screen[]).map((screen) => ({
    path: localized(locale, screens[screen]),
    title: messages[locale].screens[screen].title,
    ...(tradingHeaderScreens.includes(screen) && { heading: messages[locale].tabs.trading }),
  })),
  {
    path: localized(locale, '/account/support/new'),
    title: messages[locale].support.new.title,
  },
  {
    path: localized(locale, '/account/settings/close-account'),
    title: messages[locale].accountHub.closeAccount.title,
  },
  {
    path: localized(locale, '/demo/casino/verify'),
    title: messages[locale].casino.verify.title,
  },
  {
    path: localized(locale, '/demo/casino/limits'),
    title: messages[locale].casino.safety.limits.title,
  },
  {
    path: localized(locale, '/real/wallet/withdraw'),
    title: messages[locale].wallet.withdraw.title,
  },
  {
    path: localized(locale, '/account/settings/identity'),
    title: messages[locale].identity.title,
  },
  {
    path: localized(locale, '/account/settings/profile'),
    title: messages[locale].profile.page.title,
  },
  {
    path: localized(locale, '/account/settings/security'),
    title: messages[locale].auth.securityPage.title,
  },
  {
    path: localized(locale, '/account/settings/notifications'),
    title: messages[locale].notifications.preferences.title,
  },
];

// The app's own backend is not a third party.
const supabaseOrigin = existsSync('.env.local')
  ? new URL(parseEnv(readFileSync('.env.local', 'utf8')).NEXT_PUBLIC_SUPABASE_URL ?? 'http://none')
      .origin
  : null;

/** Collects everything that should never happen while a page loads. */
export function watchProblems(page: Page, baseURL: string): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') {
      problems.push(`console: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => problems.push(`page: ${error.message}`));
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`);
  });
  page.on('request', (request) => {
    const { origin, protocol } = new URL(request.url());
    // The charts read Binance's public market data in the browser (redesign step 5).
    const declared = [baseURL, supabaseOrigin, priceFeedOrigin];
    if (protocol.startsWith('http') && !declared.includes(origin)) {
      problems.push(`third party: ${request.url()}`);
    }
  });
  return problems;
}

export const horizontalOverflow = (page: Page) =>
  page.evaluate(() => {
    const { scrollWidth, clientWidth } = document.documentElement;
    return scrollWidth - clientWidth;
  });

/** A screenshot of the page in light mode for the design review, then back to how it was. */
export async function attachLight(
  page: Page,
  attach: (name: string, options: { body: Buffer; contentType: string }) => Promise<void>,
  name: string,
  fullPage = true,
) {
  const before = await page.evaluate(() => {
    const theme = document.documentElement.dataset.theme ?? null;
    document.documentElement.dataset.theme = 'light';
    return theme;
  });
  await attach(`${name}-light`, {
    body: await page.screenshot({ fullPage }),
    contentType: 'image/png',
  });
  await page.evaluate((theme) => {
    if (theme === null) delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
  }, before);
}
