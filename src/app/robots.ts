import type { MetadataRoute } from 'next';

import { searchIndexing, SITE_ORIGIN } from '@/lib/landing-seo';

/**
 * Closed to crawlers until SEARCH_INDEXING is on, as with the X-Robots-Tag header in
 * next.config.ts. Once open, each page's robots tag still keeps the app pages out.
 */
export default function robots(): MetadataRoute.Robots {
  if (!searchIndexing()) return { rules: { userAgent: '*', disallow: '/' } };
  return { rules: { userAgent: '*', allow: '/' }, sitemap: `${SITE_ORIGIN}/sitemap.xml` };
}
