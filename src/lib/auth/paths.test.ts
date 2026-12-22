import { describe, expect, it } from 'vitest';

import { isOpenPath, isPublicPath, safeNextPath, splitLocale, withLocale } from './paths';

describe('splitLocale', () => {
  it.each([
    ['/real/wallet', { locale: 'ar', path: '/real/wallet' }],
    ['/en/real/wallet', { locale: 'en', path: '/real/wallet' }],
    ['/en', { locale: 'en', path: '/' }],
    ['/', { locale: 'ar', path: '/' }],
    // Not English: only the exact segment counts.
    ['/english', { locale: 'ar', path: '/english' }],
  ])('%s', (pathname, expected) => {
    expect(splitLocale(pathname)).toEqual(expected);
  });

  it('is undone by withLocale', () => {
    for (const pathname of ['/real/wallet', '/en/real/wallet', '/en', '/sign-in', '/en/sign-in']) {
      const { locale, path } = splitLocale(pathname);
      expect(withLocale(locale, path)).toBe(pathname);
    }
  });
});

describe('isPublicPath', () => {
  it('opens only the sign-in and sign-up pages', () => {
    expect(isPublicPath('/sign-in')).toBe(true);
    expect(isPublicPath('/sign-up')).toBe(true);
    for (const path of ['/', '/demo', '/real/wallet', '/account', '/sign-in/x', '/design']) {
      expect(isPublicPath(path), path).toBe(false);
    }
  });
});

describe('isOpenPath', () => {
  it('adds the design preview, which guards itself, and certificate checks', () => {
    expect(isOpenPath('/sign-in')).toBe(true);
    expect(isOpenPath('/design')).toBe(true);
    expect(isOpenPath('/trading-rules')).toBe(true);
    for (const page of ['/about', '/risks', '/terms', '/privacy'])
      expect(isOpenPath(page)).toBe(true);
    expect(isOpenPath('/about/team')).toBe(false);
    expect(isOpenPath('/r/ABCD2345')).toBe(true);
    expect(isOpenPath('/r/ABCD2345/more')).toBe(false);
    expect(isOpenPath('/trading-rules/private')).toBe(false);
    expect(isOpenPath('/certificate/ABCDE-23456')).toBe(true);
    expect(isOpenPath('/certificate/ABCDE-23456/image')).toBe(true);
    for (const path of [
      '/',
      '/demo',
      '/design/x',
      '/account',
      '/certificate',
      '/certificate/',
      '/certificate/ABCDE-23456/x',
      '/certificate/ABCDE-23456/opengraph-image',
      '/certificate/../account',
    ]) {
      expect(isOpenPath(path), path).toBe(false);
    }
  });
});

describe('safeNextPath', () => {
  it.each([
    ['/real/wallet', '/real/wallet'],
    ['/en/account/settings?tab=security', '/en/account/settings?tab=security'],
    ['/demo#top', '/demo'],
  ])('keeps a path on this site: %s', (value, expected) => {
    expect(safeNextPath(value)).toBe(expected);
  });

  it.each([
    null,
    undefined,
    '',
    'real/wallet',
    '//evil.example/x',
    '/\\evil.example',
    '/\\/evil.example',
    'https://evil.example/',
    'javascript:alert(1)',
    ' /real',
    '/sign-in',
    '/en/sign-in?next=/real',
    '/sign-up',
    '/en/sign-up',
    '/welcome',
    '/en/welcome?next=/real',
  ])('refuses anything that could lead elsewhere or loop: %s', (value) => {
    expect(safeNextPath(value)).toBeNull();
  });
});
