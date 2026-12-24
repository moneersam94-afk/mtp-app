import type { Database } from '@/types/database';

type Functions = Database['public']['Functions'];

/** The investment levels, lowest first. */
export const levels = ['bronze', 'silver', 'gold', 'platinum', 'diamond'] as const;
export type Level = (typeof levels)[number];

/** Each level's own metal, for its crown. The name next to it says the same in words. */
export const levelColor: Record<Level, string> = {
  bronze: 'text-level-bronze',
  silver: 'text-level-silver',
  gold: 'text-level-gold',
  platinum: 'text-level-platinum',
  diamond: 'text-level-diamond',
};

/** Each level as a polished metal chip with dark ink (the level badge). */
export const levelMetal: Record<Level, string> = {
  bronze: 'metal-bronze',
  silver: 'metal-silver',
  gold: 'metal-gold',
  platinum: 'metal-platinum',
  diamond: 'metal-diamond',
};

export const knownLevel = (value: string | null | undefined): Level | null =>
  levels.find((level) => level === value) ?? null;

// The generated types mark every column as present; a setting the owner has not set is null.

/** One level as the settings define it (public.get_level_table): a number, 'unlimited' or null. */
export type LevelRow = {
  [K in keyof Functions['get_level_table']['Returns'][number]]: K extends 'level'
    ? string
    : string | null;
};

/** How an account moves between levels, in days (public.get_level_rules). */
export type LevelRules = {
  [K in keyof Functions['get_level_rules']['Returns'][number]]: number | null;
};
