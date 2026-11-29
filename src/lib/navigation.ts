export const spaces = ['demo', 'real'] as const;
export type Space = (typeof spaces)[number];

/**
 * The one list of screens. The tab bar, the sidebar, the pages and the tests all read it,
 * so a screen cannot exist in one place and be missing from another.
 */
export const demoScreens = {
  demoHome: '/demo',
  demoTrading: '/demo/trading',
  demoTrades: '/demo/trades',
  academy: '/demo/academy',
  challenges: '/demo/challenges',
} as const;

export const realScreens = {
  realHome: '/real',
  realTrades: '/real/trades',
  wallet: '/real/wallet',
  results: '/real/results',
} as const;

export const accountScreens = {
  team: '/account/team',
  levels: '/account/levels',
  notifications: '/account/notifications',
  settings: '/account/settings',
  support: '/account/support',
} as const;

export const ACCOUNT_PATH = '/account';

export const screens = { ...demoScreens, ...realScreens, ...accountScreens } as const;
export type Screen = keyof typeof screens;
export type DemoScreen = keyof typeof demoScreens;
export type RealScreen = keyof typeof realScreens;
export type AccountScreen = keyof typeof accountScreens;

/** Five tabs per space. The academy belongs to the demo space; the real space links to it. */
export const tabs: Record<Space, readonly (DemoScreen | RealScreen)[]> = {
  demo: ['demoHome', 'demoTrading', 'demoTrades', 'academy', 'challenges'],
  real: ['realHome', 'realTrades', 'wallet', 'results', 'academy'],
};

/**
 * A space's home is current only on its exact path; every other screen also covers its
 * own sub-pages.
 */
export function isCurrent(screen: Screen, pathname: string): boolean {
  const path = screens[screen];
  if (pathname === path) return true;
  return screen !== 'demoHome' && screen !== 'realHome' && pathname.startsWith(`${path}/`);
}
