import { createServerClient, type CookieOptions } from '@supabase/ssr';
import createMiddleware from 'next-intl/middleware';
import { NextResponse, type NextRequest } from 'next/server';

import { routing } from '@/i18n/routing';
import {
  AFTER_SIGN_IN_PATH,
  isOpenPath,
  isPublicPath,
  safeNextPath,
  SIGN_IN_PATH,
  splitLocale,
  WELCOME_PATH,
  withLocale,
} from '@/lib/auth/paths';
import {
  parseReferralCode,
  REFERRAL_COOKIE,
  REFERRAL_COOKIE_MAX_AGE_SECONDS,
} from '@/lib/auth/referral';
import { homePath, LOCALE_COOKIE, SPACE_COOKIE } from '@/lib/preferences';
import { supabasePublishableKey, supabaseUrl } from '@/lib/supabase/env';
import type { Database } from '@/types/database';

const handleLocale = createMiddleware(routing);

type Cookie = { name: string; value: string; options?: CookieOptions };

/**
 * Holds the id of the account this browser last saw with a username, so the database is
 * asked once per sign-in, not on every page. Only a convenience: an account that skipped
 * the choice has no name, and nothing else depends on it.
 */
const USERNAME_COOKIE = 'mtp-username';

/**
 * Reads the session from the cookies and refreshes it when it is about to expire. The new
 * cookies are written into the request, so the page rendered for it sees them too, and
 * collected for the response.
 */
async function readSession(request: NextRequest, refreshed: Cookie[]) {
  const supabase = createServerClient<Database>(supabaseUrl, supabasePublishableKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) request.cookies.set(name, value);
        refreshed.push(...list);
      },
    },
  });
  // Checks the token's signature; it never trusts the cookie on its own.
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) return { signedIn: false, needsSecondFactor: false, supabase };
  const userId = data.claims.sub;
  if (data.claims.aal === 'aal2')
    return { signedIn: true, needsSecondFactor: false, userId, supabase };
  // Signed in with the email code or Google only. Whether the account also has an
  // authenticator app is asked of Supabase Auth, not read from the cookie, which the
  // visitor could edit.
  const { data: verified } = await supabase.auth.getUser();
  if (!verified.user) return { signedIn: false, needsSecondFactor: false, supabase };
  const hasApp = (verified.user.factors ?? []).some((factor) => factor.status === 'verified');
  return { signedIn: true, needsSecondFactor: hasApp, userId, supabase };
}

type Session = Awaited<ReturnType<typeof readSession>>;

/** A page being opened, not a server action posted from one. */
const isOpening = (request: NextRequest) =>
  request.method === 'GET' && !request.headers.has('next-action');

/**
 * Whether the signed-in account still has to choose a username (task 1.9c): "choose" sends
 * it to the welcome page, "chosen" remembers the answer in this browser. When the database
 * cannot be asked, the page opens: the choice waits for the next page.
 */
async function usernameState(
  request: NextRequest,
  session: Session,
): Promise<'known' | 'choose' | 'chosen'> {
  if (!session.userId || request.cookies.get(USERNAME_COOKIE)?.value === session.userId) {
    return 'known';
  }
  const { data, error } = await session.supabase.rpc('get_my_profile');
  if (error) return 'known';
  return data?.[0]?.username ? 'chosen' : 'choose';
}

function redirect(request: NextRequest, pathname: string, search = '') {
  const url = request.nextUrl.clone();
  url.pathname = pathname;
  url.search = search;
  return NextResponse.redirect(url, 307);
}

/**
 * Routing and sign-in. A page that needs an account sends visitors to the sign-in page,
 * but this is a convenience, not the protection: the database checks every request on
 * its own (RLS and function checks), whatever the browser does.
 */
export default async function proxy(request: NextRequest) {
  const { pathname, search, searchParams } = request.nextUrl;
  const referralCode = parseReferralCode(searchParams.get('ref'));
  const refreshed: Cookie[] = [];
  let response: NextResponse;

  const home = homePath(pathname, {
    locale: request.cookies.get(LOCALE_COOKIE)?.value,
    space: request.cookies.get(SPACE_COOKIE)?.value,
  });

  if (home) {
    // "/" and "/en" lead to a space; that request is checked for sign-in in turn.
    response = redirect(request, home, search);
  } else {
    const { locale, path } = splitLocale(pathname);
    const session = await readSession(request, refreshed);

    if (isOpenPath(path)) {
      // A signed-in account has nothing to do on the sign-in page, but only a page being
      // opened is sent on: a server action posted from it must reach it.
      response =
        isPublicPath(path) && isOpening(request) && session.signedIn && !session.needsSecondFactor
          ? redirect(
              request,
              safeNextPath(searchParams.get('next')) ?? withLocale(locale, AFTER_SIGN_IN_PATH),
            )
          : handleLocale(request);
    } else if (!session.signedIn || session.needsSecondFactor) {
      // The invitation code is already kept in its cookie; carried on in the address, it
      // would set the cookie again after the sign-up has used it.
      const forwarded = new URLSearchParams(search);
      forwarded.delete('ref');
      const query = forwarded.size > 0 ? `?${forwarded}` : '';
      const next = new URLSearchParams({ next: `${pathname}${query}` });
      response = redirect(request, withLocale(locale, SIGN_IN_PATH), `?${next}`);
    } else {
      const username =
        path === WELCOME_PATH || !isOpening(request)
          ? 'known'
          : await usernameState(request, session);
      if (username === 'choose') {
        const next = new URLSearchParams({ next: `${pathname}${search}` });
        response = redirect(request, withLocale(locale, WELCOME_PATH), `?${next}`);
      } else {
        response = handleLocale(request);
        if (username === 'chosen' && session.userId) {
          response.cookies.set(USERNAME_COOKIE, session.userId, {
            path: '/',
            sameSite: 'lax',
            httpOnly: true,
            secure: request.nextUrl.protocol === 'https:',
          });
        }
      }
    }
  }

  for (const { name, value, options } of refreshed)
    response.cookies.set({ name, value, ...options });
  if (referralCode) {
    response.cookies.set(REFERRAL_COOKIE, referralCode, {
      path: '/',
      maxAge: REFERRAL_COOKIE_MAX_AGE_SECONDS,
      sameSite: 'lax',
      httpOnly: true,
      secure: request.nextUrl.protocol === 'https:',
    });
  }
  // Every answer here depends on who is asking, so no cache may reuse it for someone else.
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

export const config = {
  // Everything except API routes, Next.js internals and files with an extension.
  matcher: ['/((?!api|_next|.*\\..*).*)'],
};
