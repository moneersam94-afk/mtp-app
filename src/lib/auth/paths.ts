import type { Locale } from '@/i18n/routing';
import { isInvitePath } from '@/lib/auth/referral';

/** The pages a visitor can open without an account. The landing page comes in 1.13. */
export const SIGN_IN_PATH = '/sign-in';
export const SIGN_UP_PATH = '/sign-up';

/**
 * Where an account finishes setting up before anything else: a password for an email
 * account made before passwords (task 1.9e), then a username (task 1.9c). Every other page
 * sends it here first; see src/proxy.ts.
 */
export const WELCOME_PATH = '/welcome';

/**
 * Where a frozen account is sent, signed out (admin powers, part 1). Anyone may open it; it
 * names no reason.
 */
export const SUSPENDED_PATH = '/suspended';

/** Where a signed-in account lands when no other page was asked for. */
export const AFTER_SIGN_IN_PATH = '/demo/wallet';

/** Splits "/en/real/wallet" into the language and the path inside it. */
export function splitLocale(pathname: string): { locale: Locale; path: string } {
  if (pathname === '/en' || pathname.startsWith('/en/')) {
    return { locale: 'en', path: pathname.slice(3) || '/' };
  }
  return { locale: 'ar', path: pathname };
}

export function withLocale(locale: Locale, path: string): string {
  if (locale === 'ar') return path;
  return path === '/' ? '/en' : `/en${path}`;
}

export function isPublicPath(path: string): boolean {
  return path === SIGN_IN_PATH || path === SIGN_UP_PATH;
}

/** A certificate's public check and its preview image (redesign step 8b-2). */
const CERTIFICATE_PATH = /^\/certificate\/[A-Za-z0-9-]{1,20}(\/image)?$/;

/** The landing page's trust pages (task 1.13). */
const TRUST_PATHS = new Set(['/about', '/risks', '/terms', '/privacy']);

/**
 * Pages anyone can open: the sign-in and sign-up pages, the trust pages, an invitation, the
 * design preview, which shows
 * only sample content and closes itself in production (see src/lib/design-page.ts), and a
 * certificate's check, which shows only what its holder chose to share.
 */
export function isOpenPath(path: string): boolean {
  return (
    isPublicPath(path) ||
    TRUST_PATHS.has(path) ||
    isInvitePath(path) ||
    path === '/trading-rules' ||
    path === SUSPENDED_PATH ||
    path === '/design' ||
    CERTIFICATE_PATH.test(path)
  );
}

/**
 * The page to open after signing in, taken from the "next" query parameter. Only a path on
 * this site is accepted: anything that could lead elsewhere ("//evil.com", "/\evil.com",
 * "https://...") is ignored, so the sign-in page cannot be used to send people away.
 */
export function safeNextPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) {
    return null;
  }
  const base = 'https://this.site';
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    return null;
  }
  if (url.origin !== base) return null;
  const path = splitLocale(url.pathname).path;
  if (isPublicPath(path) || path === WELCOME_PATH) return null;
  return `${url.pathname}${url.search}`;
}
