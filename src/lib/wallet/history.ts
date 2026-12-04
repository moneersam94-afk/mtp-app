/**
 * The wallet history and statements (task 1.4): the filters, read from the address, and the
 * CSV file. The rows themselves come from public.get_my_wallet_history, exact.
 */

/** What a user can filter by: every category of public.ledger_transaction_types but "platform". */
export const historyCategories = [
  'deposit',
  'withdrawal',
  'withdrawal_fee',
  'trade',
  'trade_result',
  'performance_fee',
  'referral_reward_gen1',
  'referral_reward_gen2',
  'joining_reward',
  'challenge_reward',
  'correction',
] as const;
export type HistoryCategory = (typeof historyCategories)[number];

export const walletAccounts = [
  'available',
  'in_trades',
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

export type HistoryFilter = {
  category: HistoryCategory | null;
  /** Calendar days in UTC, as YYYY-MM-DD, both included. */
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

/** Reads the filter from the address; anything malformed is left out, never guessed. */
export function readHistoryFilter(
  params: Record<string, string | string[] | undefined>,
): HistoryFilter {
  const one = (name: string) => {
    const value = params[name];
    return Array.isArray(value) ? value[0] : value;
  };
  const category = one('category');
  const before = one('before');
  let from = day(one('from'));
  let to = day(one('to'));
  if (from && to && from > to) [from, to] = [to, from];
  return {
    category: historyCategories.includes(category as HistoryCategory)
      ? (category as HistoryCategory)
      : null,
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
  if (merged.from) search.set('from', merged.from);
  if (merged.to) search.set('to', merged.to);
  if (merged.before) search.set('before', String(merged.before));
  const text = search.toString();
  return text ? `?${text}` : '';
}

/**
 * A statement as CSV, for spreadsheets: UTF-8 with a byte-order mark, times in UTC, amounts
 * exactly as the ledger holds them. Every text field is quoted, and one that a spreadsheet
 * could read as a formula is prefixed so it stays text.
 */
export function statementCsv(rows: HistoryRow[]): string {
  const cell = (value: string | number | null) => {
    let text = value === null ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  const header = ['time_utc', 'category', 'type', 'balance', 'amount_usdt', 'transaction'];
  const lines = rows.map((row) =>
    [row.created_at, row.category, row.type, row.account, row.amount, row.tx_hash]
      .map(cell)
      .join(','),
  );
  return `﻿${[header.join(','), ...lines].join('\r\n')}\r\n`;
}
