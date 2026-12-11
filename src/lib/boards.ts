import type { Database } from '@/types/database';

type Functions = Database['public']['Functions'];

/** The two monthly boards (redesign step 9c-2). */
export const boardKinds = ['referral', 'academy'] as const;
export type BoardKind = (typeof boardKinds)[number];
export const isBoardKind = (value: unknown): value is BoardKind =>
  typeof value === 'string' && (boardKinds as readonly string[]).includes(value);

/** A board's month as the person sees it (get_monthly_board_info), with their own figures. */
export type MonthlyBoardInfo = Functions['get_monthly_board_info']['Returns'][number];
/** One row of a monthly board (get_monthly_board). */
export type MonthlyBoardRow = Functions['get_monthly_board']['Returns'][number];
/** A board's prizes as the admin manages them (admin_list_monthly_boards). */
export type AdminMonthlyBoard = Functions['admin_list_monthly_boards']['Returns'][number];
/** One person on a board under review (admin_monthly_board_standings). */
export type MonthlyBoardStanding = Functions['admin_monthly_board_standings']['Returns'][number];

/** Where a board's month stands, as the database works it out. */
export const boardPhases = ['running', 'review', 'final'] as const;
export type BoardPhase = (typeof boardPhases)[number];
export const isBoardPhase = (value: unknown): value is BoardPhase =>
  typeof value === 'string' && (boardPhases as readonly string[]).includes(value);

/** The stored status of a board's prizes. */
export const boardStatuses = ['draft', 'published', 'cancelled', 'ended', 'paid'] as const;
export type BoardStatus = (typeof boardStatuses)[number];
export const isBoardStatus = (value: unknown): value is BoardStatus =>
  typeof value === 'string' && (boardStatuses as readonly string[]).includes(value);

/** "2026-12-01" as "2026-12", the month the database keys a board by; null if malformed. */
export function monthKey(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const found = /^(\d{4})-(0[1-9]|1[0-2])(-\d{2})?$/.exec(value);
  return found ? `${found[1]}-${found[2]}` : null;
}

/** A month ("2026-12") named in the reader's language, read in UTC: "December 2026". */
export function monthName(value: unknown, locale: string): string {
  const key = monthKey(value);
  if (!key) return '—';
  const [year, month] = key.split('-').map(Number) as [number, number];
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-u-nu-latn' : 'en', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

/**
 * The months the admin can set prizes for: this one and the next eleven, in UTC, as
 * "YYYY-MM-01". A month already over is refused by the database too.
 */
export function upcomingMonths(now: Date = new Date(), count = 12): string[] {
  const out: string[] = [];
  for (let step = 0; step < count; step += 1) {
    const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + step, 1));
    out.push(`${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, '0')}-01`);
  }
  return out;
}

/** The settings that open each board, and that its admin form changes. */
export const boardSettingKeys = ['boards.referral_min', 'boards.academy_min'] as const;
export type BoardSettingKey = (typeof boardSettingKeys)[number];
