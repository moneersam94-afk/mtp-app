import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/types/database';

import { historyArguments, type HistoryFilter, type HistoryRow } from './history';

/** A statement holds at most this many movements; a longer period is cut and says so. */
export const STATEMENT_LIMIT = 20_000;
const PAGE = 1000;

/** Every movement of the period, newest first, read page by page from the database. */
export async function loadStatement(
  supabase: SupabaseClient<Database>,
  filter: HistoryFilter,
): Promise<{ rows: HistoryRow[]; truncated: boolean } | { error: string }> {
  const rows: HistoryRow[] = [];
  let before: number | null = null;
  while (rows.length < STATEMENT_LIMIT) {
    const { data, error } = await supabase.rpc(
      'get_my_wallet_history',
      historyArguments({ ...filter, before }, PAGE),
    );
    if (error) return { error: error.code ?? 'error' };
    const page = (data ?? []) as HistoryRow[];
    rows.push(...page);
    if (page.length < PAGE) return { rows, truncated: false };
    before = page.at(-1)?.entry_id ?? null;
  }
  return { rows: rows.slice(0, STATEMENT_LIMIT), truncated: true };
}
