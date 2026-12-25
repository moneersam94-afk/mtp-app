import type { MetadataRoute } from 'next';

import { withLocale } from '@/lib/auth/paths';
import { LANDING_PATHS, languages, SITE_ORIGIN } from '@/lib/landing-seo';

const absolute = (path: string) => `${SITE_ORIGIN}${path === '/' ? '' : path}`;

/** The public pages, each with its two languages (task 1.13). The app itself needs a sign-in. */
export default function sitemap(): MetadataRoute.Sitemap {
  return LANDING_PATHS.map((path) => ({
    url: absolute(withLocale('ar', path)),
    alternates: {
      languages: Object.fromEntries(
        Object.entries(languages(path)).map(([language, href]) => [language, absolute(href)]),
      ),
    },
  }));
}
