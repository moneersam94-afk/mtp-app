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
