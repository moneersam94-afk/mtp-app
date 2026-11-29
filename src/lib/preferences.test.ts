import { describe, expect, it } from 'vitest';

import { homePath, parseLocale, parseSpace } from './preferences';

const none = { locale: undefined, space: undefined };

describe('homePath', () => {
  it.each([
    ['/', none, '/demo'],
    ['/en', none, '/en/demo'],
    ['/', { locale: undefined, space: 'real' }, '/real'],
    ['/en', { locale: undefined, space: 'real' }, '/en/real'],
    ['/', { locale: 'en', space: undefined }, '/en/demo'],
    ['/', { locale: 'en', space: 'real' }, '/en/real'],
    ['/', { locale: 'ar', space: 'real' }, '/real'],
    // The language in the URL wins over the remembered one.
    ['/en', { locale: 'ar', space: undefined }, '/en/demo'],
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
      expect(homePath('/', { locale: value, space: value })).toBe('/demo');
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
