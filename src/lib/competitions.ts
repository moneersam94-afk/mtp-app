import type { Database } from '@/types/database';

type Functions = Database['public']['Functions'];

/** A competition as the person sees it (get_competitions), with their own figures. */
export type CompetitionView = Functions['get_competitions']['Returns'][number];
/** One row of a competition's board (get_competition_board). */
export type BoardRow = Functions['get_competition_board']['Returns'][number];
/** The person's competition account (get_my_competition_account). */
export type CompetitionAccount = Functions['get_my_competition_account']['Returns'][number];
/** A competition as the admin manages it (admin_list_competitions). */
export type AdminCompetition = Functions['admin_list_competitions']['Returns'][number];
/** One entry of a competition under review (admin_competition_standings). */
export type CompetitionStanding = Functions['admin_competition_standings']['Returns'][number];

/** Where a competition stands, as the database works it out. */
export const competitionPhases = ['upcoming', 'running', 'review', 'final'] as const;
export type CompetitionPhase = (typeof competitionPhases)[number];

export const isCompetitionPhase = (value: unknown): value is CompetitionPhase =>
  typeof value === 'string' && (competitionPhases as readonly string[]).includes(value);

/**
 * The competition the screens show: the one running, else the next one, else the last one
 * that ended. Only one runs at a time.
 */
export function shownCompetition(list: readonly CompetitionView[]): CompetitionView | null {
  for (const phase of ['running', 'upcoming', 'review', 'final'] as const) {
    const found = list.find((competition) => competition.phase === phase);
    if (found) return found;
  }
  return null;
}

/** The competition whose account the person can trade now, if any. */
export function tradableCompetition(list: readonly CompetitionView[]): CompetitionView | null {
  return list.find((competition) => competition.phase === 'running' && competition.joined) ?? null;
}

/** A percentage from the database ("-2.50") with its sign, for reading: "−2.5". */
export function returnText(value: string | null): string {
  if (value === null || !/^-?\d+(\.\d+)?$/.test(value)) return '—';
  const trimmed = value.includes('.') ? value.replace(/\.?0+$/, '') : value;
  if (trimmed === '0' || trimmed === '-0') return '0';
  return trimmed.startsWith('-') ? `−${trimmed.slice(1)}` : `+${trimmed}`;
}

/** The competition id from a page's search parameters, or null. */
export function competitionParam(value: unknown): number | null {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,15}$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

/** The levels and team ranks a board row can show. */
export const boardLevels = ['bronze', 'silver', 'gold', 'platinum', 'diamond'] as const;
export const boardRanks = ['member', 'ambassador', 'gold_ambassador', 'partner'] as const;
export const isBoardLevel = (value: unknown): value is (typeof boardLevels)[number] =>
  typeof value === 'string' && (boardLevels as readonly string[]).includes(value);
export const isBoardRank = (value: unknown): value is (typeof boardRanks)[number] =>
  typeof value === 'string' && (boardRanks as readonly string[]).includes(value);

/** What happened to a prize once paid. */
export const prizeStatuses = ['paid', 'pending', 'released', 'cancelled'] as const;
export type PrizeStatus = (typeof prizeStatuses)[number];
export const isPrizeStatus = (value: unknown): value is PrizeStatus =>
  typeof value === 'string' && (prizeStatuses as readonly string[]).includes(value);

/** The admin's places: the amounts typed, in order. Places are 1 to 50. */
export const MAX_PLACES = 50;
