import { describe, expect, it } from 'vitest';

import ar from '../../messages/ar.json';

import {
  accountScreens,
  counterpart,
  currentTab,
  demoScreens,
  isCasino,
  isCurrent,
  realScreens,
  screens,
  sharedScreens,
  tabNames,
  tabScreens,
} from './navigation';

describe('screens', () => {
  it('have unique paths', () => {
    const paths = Object.values(screens);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('live under the prefix of their area, so demo and real can never share a path', () => {
    for (const path of Object.values(demoScreens)) expect(path).toMatch(/^\/demo\//);
    for (const path of Object.values(realScreens)) expect(path).toMatch(/^\/real\//);
    for (const path of Object.values(sharedScreens)) expect(path).not.toMatch(/^\/(demo|real)/);
    for (const path of Object.values(accountScreens)) expect(path).toMatch(/^\/account\//);
  });

  it('each have a tab name and a title', () => {
    expect(Object.keys(ar.screens).sort()).toEqual(Object.keys(screens).sort());
  });
});

describe('tabs', () => {
  it('are the same five in both spaces, each with a name', () => {
    expect(Object.keys(tabScreens.demo)).toEqual([...tabNames]);
    expect(Object.keys(tabScreens.real)).toEqual([...tabNames]);
    expect(Object.keys(ar.tabs).sort()).toEqual([...tabNames].sort());
  });

  it('never lead into the other space', () => {
    for (const tab of tabNames) {
      for (const screen of tabScreens.demo[tab]) expect(screens[screen]).not.toMatch(/^\/real/);
      for (const screen of tabScreens.real[tab]) expect(screens[screen]).not.toMatch(/^\/demo/);
    }
  });
});

describe('isCurrent', () => {
  it.each([
    ['wallet', '/real/wallet', true],
    ['wallet', '/real/wallet/withdraw', true],
    ['wallet', '/real/wallets', false],
    ['academy', '/academy', true],
    ['demoTrades', '/real/trades', false],
  ] as const)('%s on %s is %s', (screen, pathname, expected) => {
    expect(isCurrent(screen, pathname)).toBe(expected);
  });

  it('marks the Trading tab on the results history', () => {
    expect(currentTab('real', '/real/results')).toBe('trading');
  });
});

describe('counterpart', () => {
  it.each([
    ['/real/wallet/withdraw', 'demo', '/demo/wallet'],
    ['/real/trading', 'demo', '/demo/trading'],
    ['/demo/trades', 'real', '/real/trades'],
    ['/real/results', 'demo', '/demo/trades'],
    ['/demo/casino', 'real', '/real/casino'],
    ['/demo/competition', 'real', '/real/trades'],
    ['/academy', 'real', '/academy'],
    ['/account/team', 'demo', '/account/team'],
  ] as const)('%s in %s is %s', (pathname, target, expected) => {
    expect(counterpart(pathname, target)).toBe(expected);
  });
});

describe('isCasino', () => {
  it('covers both casinos only', () => {
    expect(isCasino('/demo/casino')).toBe(true);
    expect(isCasino('/real/casino')).toBe(true);
    expect(isCasino('/real/wallet')).toBe(false);
  });
});
