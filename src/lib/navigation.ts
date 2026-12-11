export const spaces = ['demo', 'real'] as const;
export type Space = (typeof spaces)[number];

/**
 * The one list of screens. The tab bar, the sidebar, the pages and the tests all read it,
 * so a screen cannot exist in one place and be missing from another.
 */
export const demoScreens = {
  demoWallet: '/demo/wallet',
  demoTrades: '/demo/trades',
  demoTrading: '/demo/trading',
  demoCompetition: '/demo/competition',
  demoCasino: '/demo/casino',
} as const;

export const realScreens = {
  wallet: '/real/wallet',
  realTrades: '/real/trades',
  realTrading: '/real/trading',
  results: '/real/results',
  realCasino: '/real/casino',
} as const;

/** Shared by both spaces: they keep the tint of the space chosen last. */
export const sharedScreens = {
  academy: '/academy',
  challenges: '/challenges',
} as const;

export const accountScreens = {
  team: '/account/team',
  levels: '/account/levels',
  notifications: '/account/notifications',
  settings: '/account/settings',
  support: '/account/support',
} as const;

export const ACCOUNT_PATH = '/account';
export const ADMIN_PATH = '/admin';

export const screens = {
  ...demoScreens,
  ...realScreens,
  ...sharedScreens,
  ...accountScreens,
} as const;
export type Screen = keyof typeof screens;
export type DemoScreen = keyof typeof demoScreens;
export type RealScreen = keyof typeof realScreens;
export type SharedScreen = keyof typeof sharedScreens;
export type AccountScreen = keyof typeof accountScreens;

/** The five tabs, the same in both spaces. */
export const tabNames = ['wallet', 'trading', 'casino', 'team', 'academy'] as const;
export type Tab = (typeof tabNames)[number];

/**
 * The screens under each tab. The first is where the tab leads; the others only mark the
 * tab as current.
 */
export const tabScreens: Record<Space, Record<Tab, readonly [Screen, ...Screen[]]>> = {
  demo: {
    wallet: ['demoWallet'],
    trading: ['demoTrades', 'demoTrading', 'demoCompetition'],
    casino: ['demoCasino'],
    team: ['team'],
    academy: ['academy'],
  },
  real: {
    wallet: ['wallet'],
    trading: ['realTrades', 'realTrading', 'results'],
    casino: ['realCasino'],
    team: ['team'],
    academy: ['academy'],
  },
};

/** The two parts of the Trading tab, in the order they are shown. */
export const tradingSections: Record<Space, readonly [Screen, Screen]> = {
  demo: ['demoTrades', 'demoTrading'],
  real: ['realTrades', 'realTrading'],
};

/** Where each space opens: its wallet. */
export const spaceHome: Record<Space, '/demo/wallet' | '/real/wallet'> = {
  demo: demoScreens.demoWallet,
  real: realScreens.wallet,
};

/** A screen covers its own path and every page below it. */
export function isCurrent(screen: Screen, pathname: string): boolean {
  const path = screens[screen];
  return pathname === path || pathname.startsWith(`${path}/`);
}

export function currentTab(space: Space, pathname: string): Tab | null {
  return (
    tabNames.find((tab) => tabScreens[space][tab].some((screen) => isCurrent(screen, pathname))) ??
    null
  );
}

/** The space a path belongs to; null for the shared and account screens. */
export function spaceOf(pathname: string): Space | null {
  return (
    spaces.find((space) => pathname === `/${space}` || pathname.startsWith(`/${space}/`)) ?? null
  );
}

/** The casino is always shown on its night surface. */
export function isCasino(pathname: string): boolean {
  return isCurrent('demoCasino', pathname) || isCurrent('realCasino', pathname);
}

/**
 * The same place in the other space, for the Real / Demo switch: the matching section of the
 * Trading tab, otherwise the same tab. Shared screens stay where they are.
 */
export function counterpart(pathname: string, target: Space): string {
  const from = spaceOf(pathname);
  if (!from || from === target) return pathname;
  const section = tradingSections[from].findIndex((screen) => isCurrent(screen, pathname));
  if (section >= 0) return screens[tradingSections[target][section]!];
  const tab = currentTab(from, pathname);
  return screens[tabScreens[target][tab ?? 'wallet'][0]];
}
