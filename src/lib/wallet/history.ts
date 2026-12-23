/**
 * The wallet history and statements (task 1.4): the filters, read from the address, and the
 * CSV file. The rows themselves come from public.get_my_wallet_history, exact.
 */

/** What a user can filter by: categories that have subscriber ledger entries. */
export const historyCategories = [
  'deposit',
  'withdrawal',
  'withdrawal_fee',
  'trade',
  'trade_result',
  'position',
  'position_result',
  'performance_fee',
  'referral_reward_gen1',
  'referral_reward_gen2',
  'joining_reward',
  'challenge_reward',
  'correction',
  'casino_transfer',
  'casino_round',
] as const;
export type HistoryCategory = (typeof historyCategories)[number];

export const walletAccounts = [
  'available',
  'in_trades',
  'in_positions',
  'casino',
  'pending_withdrawal',
  'pending_rewards',
] as const;
export type WalletAccount = (typeof walletAccounts)[number];

export type HistoryRow = {
  entry_id: number;
  created_at: string;
  type: string;
  category: string;
  account: string;
  amount: string;
  tx_hash: string | null;
};

/**
 * The periods a user picks from; "custom" shows two days to choose. No period means all
 * time. The days are counted in UTC, the platform's time.
 */
export const historyPeriods = [
  'this_month',
  'last_month',
  'last_30_days',
  'last_90_days',
  'this_year',
  'custom',
] as const;
export type HistoryPeriod = (typeof historyPeriods)[number];

export type HistoryFilter = {
  category: HistoryCategory | null;
  period: HistoryPeriod | null;
  /** Calendar days in UTC, as YYYY-MM-DD, both included; a named period sets them itself. */
  from: string | null;
  to: string | null;
  before: number | null;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function day(value: string | undefined): string | null {
  if (!value || !DAY.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : value;
}

const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const utcDay = (year: number, month: number, date: number) =>
  isoDay(new Date(Date.UTC(year, month, date)));

/** The first and last UTC day of a named period, as of now. */
function periodDays(period: Exclude<HistoryPeriod, 'custom'>, now: Date) {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const today = isoDay(now);
  const daysBack = (days: number) => utcDay(year, month, now.getUTCDate() - (days - 1));
  switch (period) {
    case 'this_month':
      return { from: utcDay(year, month, 1), to: today };
    case 'last_month':
      return { from: utcDay(year, month - 1, 1), to: utcDay(year, month, 0) };
    case 'last_30_days':
      return { from: daysBack(30), to: today };
    case 'last_90_days':
      return { from: daysBack(90), to: today };
    case 'this_year':
      return { from: utcDay(year, 0, 1), to: today };
  }
}

/** Reads the filter from the address; anything malformed is left out, never guessed. */
export function readHistoryFilter(
  params: Record<string, string | string[] | undefined>,
  now: Date = new Date(),
): HistoryFilter {
  const one = (name: string) => {
    const value = params[name];
    return Array.isArray(value) ? value[0] : value;
  };
  const category = one('category');
  const before = one('before');
  const named = one('period');
  let period = historyPeriods.includes(named as HistoryPeriod) ? (named as HistoryPeriod) : null;
  let from: string | null = null;
  let to: string | null = null;
  if (period && period !== 'custom') {
    ({ from, to } = periodDays(period, now));
  } else if (period === 'custom' || (!named && (one('from') || one('to')))) {
    // An address with days and no period (an older link) is a custom period.
    period = 'custom';
    from = day(one('from'));
    to = day(one('to'));
    if (from && to && from > to) [from, to] = [to, from];
  }
  return {
    category: historyCategories.includes(category as HistoryCategory)
      ? (category as HistoryCategory)
      : null,
    period,
    from,
    to,
    before: before && /^[1-9]\d{0,17}$/.test(before) ? Number(before) : null,
  };
}

/** The filter as the database function's arguments: whole UTC days, the last one included. */
export function historyArguments(filter: HistoryFilter, limit: number) {
  const nextDay = (value: string) =>
    new Date(Date.parse(`${value}T00:00:00Z`) + 86_400_000).toISOString();
  return {
    ...(filter.category && { p_category: filter.category }),
    ...(filter.from && { p_from: `${filter.from}T00:00:00Z` }),
    ...(filter.to && { p_to: nextDay(filter.to) }),
    ...(filter.before && { p_before: filter.before }),
    p_limit: limit,
  };
}

/** The address of the same view with some values changed (empty ones are dropped). */
export function historySearch(filter: HistoryFilter, changes: Partial<HistoryFilter> = {}): string {
  const merged = { ...filter, ...changes };
  const search = new URLSearchParams();
  if (merged.category) search.set('category', merged.category);
  if (merged.period) search.set('period', merged.period);
  // A named period is worked out again on each visit; only a custom one carries its days.
  if (merged.period === 'custom' && merged.from) search.set('from', merged.from);
  if (merged.period === 'custom' && merged.to) search.set('to', merged.to);
  if (merged.before) search.set('before', String(merged.before));
  const text = search.toString();
  return text ? `?${text}` : '';
}

/**
 * A CSV file for spreadsheets: UTF-8 with a byte-order mark. Every text field is quoted, and
 * one that a spreadsheet could read as a formula is prefixed so it stays text.
 */
export function csvFile(header: string[], rows: (string | number | null)[][]): string {
  const cell = (value: string | number | null) => {
    let text = value === null ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  const lines = rows.map((row) => row.map(cell).join(','));
  return `﻿${[header.join(','), ...lines].join('\r\n')}\r\n`;
}

/** A statement as CSV: times in UTC, amounts exactly as the ledger holds them. */
export function statementCsv(rows: HistoryRow[]): string {
  return csvFile(
    ['time_utc', 'category', 'type', 'balance', 'amount_usdt', 'transaction'],
    rows.map((row) => [
      row.created_at,
      row.category,
      row.type,
      row.account,
      row.amount,
      row.tx_hash,
    ]),
  );
}
