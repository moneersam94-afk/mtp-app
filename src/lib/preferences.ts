import type { Locale } from '@/i18n/routing';
import { spaceHome, type Space } from '@/lib/navigation';

/**
 * Preferences kept in the browser until accounts exist (task 1.1). They only choose which
 * screen opens first, so they hold nothing sensitive and are never trusted for access.
 */
export const LOCALE_COOKIE = 'locale';
export const SPACE_COOKIE = 'space';

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

export function parseLocale(value: string | undefined): Locale {
  return value === 'en' ? 'en' : 'ar';
}

/** New visitors start in the demo space. */
export function parseSpace(value: string | undefined): Space {
  return value === 'real' ? 'real' : 'demo';
}

/**
 * Where "/" and "/en" lead: the wallet of the last space used, in the language asked for or
 * chosen.
 */
export function homePath(
  pathname: string,
  cookies: { locale: string | undefined; space: string | undefined },
): string | null {
  const wallet = spaceHome[parseSpace(cookies.space)];
  if (pathname === '/en') return `/en${wallet}`;
  if (pathname !== '/') return null;
  return parseLocale(cookies.locale) === 'en' ? `/en${wallet}` : wallet;
}

// Search engines and link previews get the page they asked for.
const ROBOT = /bot|crawl|spider|slurp|preview/i;

/**
 * Where "/" leads a visitor without an account (task 1.13): English when they chose it, or
 * when they chose nothing and the device's first language is English; otherwise null, and
 * the Arabic landing page opens.
 */
export function landingRedirect(
  pathname: string,
  visitor: {
    locale: string | undefined;
    acceptLanguage: string | null;
    userAgent: string | null;
  },
): string | null {
  if (pathname !== '/' || visitor.locale === 'ar') return null;
  if (visitor.locale === 'en') return '/en';
  if (ROBOT.test(visitor.userAgent ?? '')) return null;
  const first = visitor.acceptLanguage?.split(',')[0]?.split(';')[0]?.trim().toLowerCase() ?? '';
  return first === 'en' || first.startsWith('en-') ? '/en' : null;
}

/** Browser only. */
export function rememberPreference(
  ...[name, value]: [typeof LOCALE_COOKIE, Locale] | [typeof SPACE_COOKIE, Space]
): void {
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${name}=${value}; Path=/; Max-Age=${ONE_YEAR_SECONDS}; SameSite=Lax${secure}`;
}

/** Browser only. */
export function hasChosenLocale(): boolean {
  return document.cookie.split('; ').some((cookie) => cookie.startsWith(`${LOCALE_COOKIE}=`));
}
