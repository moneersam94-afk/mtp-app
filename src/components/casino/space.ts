/** Which casino a component plays in: virtual chips, or real USDT in the casino balance. */
export type Space = 'demo' | 'real';

/** The casino screens of a space, for links that must stay inside it. */
export const casinoBase = (space: Space) => `/${space}/casino` as const;
