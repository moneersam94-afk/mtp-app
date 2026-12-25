import { describe, expect, it } from 'vitest';

import { homePath, landingRedirect, parseLocale, parseSpace } from './preferences';

const none = { locale: undefined, space: undefined };

describe('homePath', () => {
  it.each([
    ['/', none, '/demo/wallet'],
    ['/en', none, '/en/demo/wallet'],
    ['/', { locale: undefined, space: 'real' }, '/real/wallet'],
    ['/en', { locale: undefined, space: 'real' }, '/en/real/wallet'],
    ['/', { locale: 'en', space: undefined }, '/en/demo/wallet'],
    ['/', { locale: 'en', space: 'real' }, '/en/real/wallet'],
    ['/', { locale: 'ar', space: 'real' }, '/real/wallet'],
    // The language in the URL wins over the remembered one.
    ['/en', { locale: 'ar', space: undefined }, '/en/demo/wallet'],
  ])('%s with %o leads to %s', (pathname, cookies, expected) => {
    expect(homePath(pathname, cookies)).toBe(expected);
  });

  it.each(['/demo', '/real', '/en/demo', '/ar', '/account', '/english', '//', '/en/'])(
    'leaves %s alone',
    (pathname) => {
      expect(homePath(pathname, { locale: 'en', space: 'real' })).toBeNull();
    },
  );

  it.each(['//evil.example', 'https://evil.example', '../real', 'REAL', 'real ', '<script>'])(
    'never builds a path from the cookie text (%s)',
    (value) => {
      expect(homePath('/', { locale: value, space: value })).toBe('/demo/wallet');
    },
  );
});

describe('parsing', () => {
  it('falls back to Arabic and to the demo space', () => {
    for (const value of [undefined, '', 'fr', 'EN', 'Real']) {
      expect(parseLocale(value)).toBe('ar');
      expect(parseSpace(value)).toBe('demo');
    }
  });
});

describe('landingRedirect', () => {
  const visitor = (
    acceptLanguage: string | null,
    locale?: string,
    userAgent: string | null = 'Mozilla/5.0',
  ) => ({ acceptLanguage, locale, userAgent });

  it.each([
    ['en-US,en;q=0.9', '/en'],
    ['en', '/en'],
    ['EN-gb', '/en'],
    ['ar-SA,en;q=0.8', null],
    ['fr-FR,en;q=0.5', null],
    ['english', null],
    ['', null],
    [null, null],
  ])('a device in %s leads to %s', (acceptLanguage, expected) => {
    expect(landingRedirect('/', visitor(acceptLanguage))).toBe(expected);
  });

  it('follows the language the visitor chose over the device', () => {
    expect(landingRedirect('/', visitor('en-US', 'ar'))).toBeNull();
    expect(landingRedirect('/', visitor('ar-SA', 'en'))).toBe('/en');
    expect(landingRedirect('/', visitor('en-US', 'junk'))).toBe('/en');
  });

  it('never moves a search engine', () => {
    const bot = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
    expect(landingRedirect('/', visitor('en-US', undefined, bot))).toBeNull();
  });

  it.each(['/en', '/demo', '/en/demo'])('leaves %s alone', (pathname) => {
    expect(landingRedirect(pathname, visitor('en-US', 'en'))).toBeNull();
  });
});
