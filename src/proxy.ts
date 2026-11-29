import createMiddleware from 'next-intl/middleware';
import { NextResponse, type NextRequest } from 'next/server';

import { routing } from '@/i18n/routing';
import { homePath, LOCALE_COOKIE, SPACE_COOKIE } from '@/lib/preferences';

const handleLocale = createMiddleware(routing);

// Routing only. Nothing here protects data: access is enforced by the database.
export default function proxy(request: NextRequest) {
  const home = homePath(request.nextUrl.pathname, {
    locale: request.cookies.get(LOCALE_COOKIE)?.value,
    space: request.cookies.get(SPACE_COOKIE)?.value,
  });

  if (home) {
    const url = request.nextUrl.clone();
    url.pathname = home;
    const response = NextResponse.redirect(url, 307);
    // The target depends on cookies, so no cache may reuse it for someone else.
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  }

  return handleLocale(request);
}

export const config = {
  // Everything except API routes, Next.js internals and files with an extension.
  matcher: ['/((?!api|_next|.*\\..*).*)'],
};
