import { afterEach, describe, expect, it, vi } from 'vitest';

import robots from '@/app/robots';
import sitemap from '@/app/sitemap';

import { landingMetadata, languages } from './landing-seo';

describe('landing search setup', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('gives each page its two languages, Arabic by default', () => {
    expect(languages('/')).toEqual({ ar: '/', en: '/en', 'x-default': '/' });
    expect(languages('/risks')).toEqual({ ar: '/risks', en: '/en/risks', 'x-default': '/risks' });
    expect(landingMetadata('en', '/about', 'About us', 'x').alternates?.canonical).toBe(
      '/en/about',
    );
  });

  it('lists only the public pages, with full addresses', () => {
    const entries = sitemap();
    expect(entries.map((entry) => entry.url)).toEqual([
      'https://king4trade.com',
      'https://king4trade.com/about',
      'https://king4trade.com/risks',
      'https://king4trade.com/terms',
      'https://king4trade.com/privacy',
    ]);
    expect(entries[0]?.alternates?.languages).toMatchObject({ en: 'https://king4trade.com/en' });
  });

  it('stays closed to crawlers until the owner turns indexing on', () => {
    vi.stubEnv('APP_ENV', 'production');
    vi.stubEnv('SEARCH_INDEXING', '');
    expect(robots().rules).toEqual({ userAgent: '*', disallow: '/' });
    expect(landingMetadata('ar', '/', 't', 'd').robots).toEqual({ index: false, follow: false });
    vi.stubEnv('APP_ENV', 'staging');
    vi.stubEnv('SEARCH_INDEXING', 'on');
    expect(robots()).toMatchObject({ sitemap: 'https://king4trade.com/sitemap.xml' });
    expect(landingMetadata('ar', '/', 't', 'd').robots).toEqual({ index: true, follow: true });
  });
});
