import { describe, expect, it } from 'vitest';

import ar from '../../messages/ar.json';

import { accountScreens, demoScreens, isCurrent, realScreens, screens, tabs } from './navigation';

describe('screens', () => {
  it('have unique paths', () => {
    const paths = Object.values(screens);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('live under the prefix of their area, so demo and real can never share a path', () => {
    for (const path of Object.values(demoScreens)) expect(path).toMatch(/^\/demo(\/|$)/);
    for (const path of Object.values(realScreens)) expect(path).toMatch(/^\/real(\/|$)/);
    for (const path of Object.values(accountScreens)) expect(path).toMatch(/^\/account\//);
  });

  it('each have a tab name and a title', () => {
    expect(Object.keys(ar.screens).sort()).toEqual(Object.keys(screens).sort());
  });
});

describe('tabs', () => {
  it.each(['demo', 'real'] as const)('%s has five different tabs', (space) => {
    expect(tabs[space]).toHaveLength(5);
    expect(new Set(tabs[space]).size).toBe(5);
  });

  it('only cross into the other space through the academy', () => {
    expect(tabs.demo.filter((screen) => !screens[screen].startsWith('/demo'))).toEqual([]);
    expect(tabs.real.filter((screen) => !screens[screen].startsWith('/real'))).toEqual(['academy']);
  });

  it.each(['demo', 'real'] as const)('%s has no two tabs with the same name', (space) => {
    const names = tabs[space].map((screen) => ar.screens[screen].tab);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('isCurrent', () => {
  it.each([
    ['demoHome', '/demo', true],
    ['demoHome', '/demo/trading', false],
    ['realHome', '/real', true],
    ['realHome', '/real/wallet', false],
    ['wallet', '/real/wallet', true],
    ['wallet', '/real/wallet/history', true],
    ['wallet', '/real/wallets', false],
    ['academy', '/demo/academy', true],
    ['demoTrades', '/real/trades', false],
  ] as const)('%s on %s is %s', (screen, pathname, expected) => {
    expect(isCurrent(screen, pathname)).toBe(expected);
  });
});
