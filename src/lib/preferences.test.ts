import { describe, expect, it } from 'vitest';

import { homePath, parseLocale, parseSpace } from './preferences';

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
