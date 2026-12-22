import type { Metadata } from 'next';

import type { Locale } from '@/i18n/routing';
import { withLocale } from '@/lib/auth/paths';

/** The public address search engines and shared links use (staging is never indexed). */
export const SITE_ORIGIN = 'https://king4trade.com';

/** The owner's switch (SEARCH_INDEXING): off until they turn it on. */
export function searchIndexing(): boolean {
  return process.env.SEARCH_INDEXING === 'on';
}

/** The landing page and its trust pages, in the order the sitemap lists them (task 1.13). */
export const LANDING_PATHS = ['/', '/about', '/risks', '/terms', '/privacy'] as const;

/** Each language's address for a landing path, for hreflang and the sitemap. */
export function languages(path: string) {
  return { ar: withLocale('ar', path), en: withLocale('en', path), 'x-default': path };
}

/**
 * Title, description, language alternates and the share picture of a landing page. The
 * picture shows only the crown and the name, so one file serves both languages.
 */
export function landingMetadata(
  locale: Locale,
  path: string,
  title: string,
  description: string,
): Metadata {
  const url = withLocale(locale, path);
  const open = searchIndexing();
  return {
    metadataBase: new URL(SITE_ORIGIN),
    // Overrides the layout's noindex for these pages only.
    robots: { index: open, follow: open },
    description,
    alternates: { canonical: url, languages: languages(path) },
    openGraph: {
      type: 'website',
      siteName: 'King4Trade',
      locale: locale === 'ar' ? 'ar_SA' : 'en_US',
      url,
      title,
      description,
      images: [{ url: '/og.png', width: 1200, height: 630, alt: 'King4Trade' }],
    },
    twitter: { card: 'summary_large_image', title, description, images: ['/og.png'] },
  };
}
