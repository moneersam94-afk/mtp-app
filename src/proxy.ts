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
  SIGN_UP_PATH,
  splitLocale,
  SUSPENDED_PATH,
  WELCOME_PATH,
  withLocale,
} from '@/lib/auth/paths';
import {
  inviteCode,
  parseReferralCode,
  REFERRAL_COOKIE,
  REFERRAL_COOKIE_MAX_AGE_SECONDS,
} from '@/lib/auth/referral';
import { readSigningKey, signDeviceSignal } from '@/lib/device-signal';
import {
  DEVICE_COOKIE,
  DEVICE_COOKIE_MAX_AGE,
  DEVICE_SEEN_COOKIE,
  FINGERPRINT_COOKIE,
  readDeviceId,
  readFingerprint,
  seenMark,
} from '@/lib/devices';
import { homePath, landingRedirect, LOCALE_COOKIE, SPACE_COOKIE } from '@/lib/preferences';
import { takeRequestNetwork, type RequestNetwork } from '@/lib/request-network';
import { supabasePublishableKey, supabaseUrl } from '@/lib/supabase/env';
import type { Database } from '@/types/database';

const handleLocale = createMiddleware(routing);

type Cookie = { name: string; value: string; options?: CookieOptions };

/**
 * Holds the id of the account this browser last saw fully set up (a password where one is
 * needed, and a username), so the database is asked once per sign-in, not on every page.
 * Only a convenience: Supabase Auth and the database check every request on their own.
 * Renamed from "mtp-username" with task 1.9e, so every account is asked again once.
 */
const SETUP_COOKIE = 'mtp-setup';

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
  const { data: stored } = await supabase.auth.getSession();
  const { data: verified } = await supabase.auth.getUser();
  // A session the admin ended (admin powers, part 1) still names its account until the
  // token expires, so a frozen account can be shown why; it is never treated as signed in.
  // Supabase Auth forgets the ended session, so its token is kept to ask the database.
  if (!verified.user) {
    const endedToken = stored.session?.access_token;
    return { signedIn: false, needsSecondFactor: false, userId, endedToken, supabase };
  }
  const hasApp = (verified.user.factors ?? []).some((factor) => factor.status === 'verified');
  return { signedIn: true, needsSecondFactor: hasApp, userId, supabase };
}

type Session = Awaited<ReturnType<typeof readSession>>;

/**
 * Holds the account and the minute its standing was last asked, so the database is asked
 * at most once a minute per browser. Only a convenience: a frozen or signed-out session is
 * refused by the database and Supabase Auth on their own (admin powers, part 1).
 */
const STANDING_COOKIE = 'mtp-standing';

/**
 * Whether the admin froze this account or ended this session. "ok" when the database cannot
 * be asked: the next minute asks again.
 */
async function standing(request: NextRequest, session: Session, now: number) {
  const mark = `${session.userId}:${Math.floor(now / 60_000)}`;
  if (!session.userId || request.cookies.get(STANDING_COOKIE)?.value === mark) return { mark };
  if ('endedToken' in session && session.endedToken) {
    // The database checks the token's signature itself.
    const answer = await fetch(`${supabaseUrl}/rest/v1/rpc/get_my_standing`, {
      method: 'POST',
      headers: {
        apikey: supabasePublishableKey,
        authorization: `Bearer ${session.endedToken}`,
        'content-type': 'application/json',
      },
      body: '{}',
    }).catch(() => null);
    const state: unknown = answer?.ok ? await answer.json().catch(() => 'ok') : 'ok';
    return { mark, asked: true, state };
  }
  const { data, error } = await session.supabase.rpc('get_my_standing');
  return { mark, asked: true, state: error ? 'ok' : data };
}

/** A page being opened, not a server action posted from one. */
const isOpening = (request: NextRequest) =>
  request.method === 'GET' && !request.headers.has('next-action');

/**
 * Whether the signed-in account still has to set something up before the app opens: a
 * password for an email account made before passwords (task 1.9e), or a username (task
 * 1.9c). "choose" sends it to the welcome page, "chosen" remembers the answer in this
 * browser. When the database cannot be asked, the page opens: the setup waits for the next.
 */
async function setupState(
  request: NextRequest,
  session: Session,
): Promise<'known' | 'choose' | 'chosen'> {
  if (!session.userId || request.cookies.get(SETUP_COOKIE)?.value === session.userId) {
    return 'known';
  }
  const { data, error } = await session.supabase.rpc('get_my_account_setup');
  const setup = data?.[0];
  if (error || !setup) return 'known';
  return setup.username && !setup.needs_password ? 'chosen' : 'choose';
}

/**
 * Records that the signed-in account was seen on this browser (task 1.9d): at sign-in, then
 * at most once a UTC day. The server signs what it saw, so the database records the address
 * and country only as the host gave them. Never in the way: a failure is logged and the page
 * opens as usual. Without DEVICE_SIGNING_SECRET (local) nothing is recorded.
 */
async function recordDevice(
  request: NextRequest,
  response: NextResponse,
  session: Session,
  device: string,
  network: RequestNetwork,
) {
  const key = readSigningKey(process.env.DEVICE_SIGNING_SECRET);
  if (!key || !session.userId) return;
  const now = new Date();
  const mark = seenMark(session.userId, now);
  if (request.cookies.get(DEVICE_SEEN_COOKIE)?.value === mark) return;
  const signal = {
    userId: session.userId,
    device,
    fingerprint: readFingerprint(request.cookies.get(FINGERPRINT_COOKIE)?.value),
    ...network,
    issuedAt: Math.floor(now.getTime() / 1000),
  };
  const { error } = await session.supabase.rpc('record_device_signal', {
    p_device: signal.device,
    p_fingerprint: signal.fingerprint ?? '',
    p_ip: signal.ip ?? '',
    p_country: signal.country ?? '',
    p_issued_at: signal.issuedAt,
    p_signature: await signDeviceSignal(key, signal),
  });
  // Only the error's code and hint: never the values.
  if (error) console.warn('Device signal not recorded:', error.code, error.hint);
  // Asked once a day either way, so a fault cannot slow every page.
  response.cookies.set(DEVICE_SEEN_COOKIE, mark, {
    path: '/',
    maxAge: 2 * 24 * 60 * 60,
    sameSite: 'lax',
    httpOnly: true,
    secure: request.nextUrl.protocol === 'https:',
  });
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
  const network = takeRequestNetwork(
    request.headers,
    process.env.CLOUDFLARE_PROXY_SECRET,
    process.env.VERCEL === '1',
  );
  const { pathname, search, searchParams } = request.nextUrl;
  // From ?ref=... on any page, or from an invitation page's own address (task 1.13).
  const referralCode =
    parseReferralCode(searchParams.get('ref')) ?? inviteCode(splitLocale(pathname).path);
  const refreshed: Cookie[] = [];
  let response: NextResponse;
  // The signed-in account a page is being opened for, if any.
  let opener: Session | null = null;
  // The landing page, the same for every visitor without an account (task 1.13).
  let landing = false;

  const home = homePath(pathname, {
    locale: request.cookies.get(LOCALE_COOKIE)?.value,
    space: request.cookies.get(SPACE_COOKIE)?.value,
  });

  if (home) {
    const session = await readSession(request, refreshed);
    const english = session.signedIn
      ? null
      : landingRedirect(pathname, {
          locale: request.cookies.get(LOCALE_COOKIE)?.value,
          acceptLanguage: request.headers.get('accept-language'),
          userAgent: request.headers.get('user-agent'),
        });
    if (session.signedIn) {
      // "/" and "/en" lead an account to a space; that request is checked in turn.
      response = redirect(request, home, search);
    } else if (english) {
      response = redirect(request, english, search);
    } else {
      response = handleLocale(request);
      landing = true;
    }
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
    } else if (
      !session.signedIn &&
      isOpening(request) &&
      (await standing(request, session, Date.now())).state === 'frozen'
    ) {
      await session.supabase.auth.signOut({ scope: 'local' });
      response = redirect(request, withLocale(locale, SUSPENDED_PATH));
    } else if (!session.signedIn || session.needsSecondFactor) {
      // The invitation code is already kept in its cookie; carried on in the address, it
      // would set the cookie again after the sign-up has used it.
      const forwarded = new URLSearchParams(search);
      forwarded.delete('ref');
      const query = forwarded.size > 0 ? `?${forwarded}` : '';
      const next = new URLSearchParams({ next: `${pathname}${query}` });
      // An invitation is for someone new: it opens the sign-up page (task 1.9e).
      const entry = referralCode && !session.signedIn ? SIGN_UP_PATH : SIGN_IN_PATH;
      response = redirect(request, withLocale(locale, entry), `?${next}`);
    } else {
      const known = isOpening(request) ? await standing(request, session, Date.now()) : null;
      const blocked = known?.state === 'frozen' || known?.state === 'signed_out';
      const setup =
        blocked || path === WELCOME_PATH || !isOpening(request)
          ? 'known'
          : await setupState(request, session);
      if (blocked) {
        // Clears this browser's session cookies; the session itself was ended by the admin.
        await session.supabase.auth.signOut({ scope: 'local' });
        response =
          known?.state === 'frozen'
            ? redirect(request, withLocale(locale, SUSPENDED_PATH))
            : redirect(request, withLocale(locale, SIGN_IN_PATH));
      } else if (setup === 'choose') {
        const next = new URLSearchParams({ next: `${pathname}${search}` });
        response = redirect(request, withLocale(locale, WELCOME_PATH), `?${next}`);
      } else {
        response = handleLocale(request);
        if (isOpening(request)) opener = session;
        if (known?.asked) {
          response.cookies.set(STANDING_COOKIE, known.mark, {
            path: '/',
            maxAge: 120,
            sameSite: 'lax',
            httpOnly: true,
            secure: request.nextUrl.protocol === 'https:',
          });
        }
        if (setup === 'chosen' && session.userId) {
          response.cookies.set(SETUP_COOKIE, session.userId, {
            path: '/',
            sameSite: 'lax',
            httpOnly: true,
            secure: request.nextUrl.protocol === 'https:',
          });
        }
      }
    }
    // Signed out: the next sign-in asks again. An account reopened after a closure has lost
    // the password this browser remembers it had (admin powers, part 6).
    if (!session.signedIn && request.cookies.has(SETUP_COOKIE)) {
      response.cookies.delete(SETUP_COOKIE);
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
  // A cache may keep the landing page only when this answer sets no cookie of any kind, so
  // it gets no device id either: the sign-up page sets one.
  if (landing && refreshed.length === 0 && !referralCode) return response;
  // A random id for this browser (task 1.9d), kept 2 years. httpOnly: no script reads it.
  const knownDevice = readDeviceId(request.cookies.get(DEVICE_COOKIE)?.value);
  const deviceId = knownDevice ?? crypto.randomUUID();
  if (!knownDevice) {
    response.cookies.set(DEVICE_COOKIE, deviceId, {
      path: '/',
      maxAge: DEVICE_COOKIE_MAX_AGE,
      sameSite: 'lax',
      httpOnly: true,
      secure: request.nextUrl.protocol === 'https:',
    });
  }
  if (opener) await recordDevice(request, response, opener, deviceId, network);
  // Every answer here depends on who is asking, so no cache may reuse it for someone else.
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

export const config = {
  // Everything except API routes, Next.js internals and files with an extension.
  matcher: ['/((?!api|_next|.*\\..*).*)'],
};
