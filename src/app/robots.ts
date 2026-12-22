import type { MetadataRoute } from 'next';

import { SITE_ORIGIN } from '@/lib/landing-seo';

/**
 * Only production may be crawled, as with the X-Robots-Tag header in next.config.ts. Until
 * launch every page also carries robots noindex (src/app/[locale]/layout.tsx): that is the
 * switch to turn at launch, together with this file.
 */
export default function robots(): MetadataRoute.Robots {
  if (process.env.APP_ENV !== 'production') return { rules: { userAgent: '*', disallow: '/' } };
  return { rules: { userAgent: '*', allow: '/' }, sitemap: `${SITE_ORIGIN}/sitemap.xml` };
}
