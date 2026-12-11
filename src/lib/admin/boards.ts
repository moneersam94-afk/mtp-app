import { notFound } from 'next/navigation';

import {
  boardSettingKeys,
  type AdminMonthlyBoard,
  type BoardSettingKey,
  type MonthlyBoardStanding,
} from '@/lib/boards';
import { supabaseServer } from '@/lib/supabase/server';

/**
 * Every board's prizes, or one board's. Anyone without boards.manage gets "not found", so
 * the admin area does not announce itself.
 */
export async function loadAdminBoards(id?: number) {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc(
    'admin_list_monthly_boards',
    id === undefined ? {} : { p_id: id },
  );
  if (error?.code === '42501') notFound();
  return { boards: (data ?? []) as AdminMonthlyBoard[], failed: Boolean(error) };
}

/** A board's people, best first, with what the review needs to see. */
export async function loadBoardStandings(id: number) {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('admin_monthly_board_standings', { p_id: id });
  if (error?.code === '42501') notFound();
  return { standings: (data ?? []) as MonthlyBoardStanding[], failed: Boolean(error) };
}

export type BoardSettings = Record<BoardSettingKey, string | null>;
export type BoardSettingVersions = Record<BoardSettingKey, number | null>;

/** The least number each board needs, with the version a change replaces. */
export async function loadBoardSettings() {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('get_settings');
  if (error?.code === '42501') notFound();
  const values = Object.fromEntries(boardSettingKeys.map((key) => [key, null])) as BoardSettings;
  const versions = Object.fromEntries(
    boardSettingKeys.map((key) => [key, null]),
  ) as BoardSettingVersions;
  for (const row of data ?? []) {
    if ((boardSettingKeys as readonly string[]).includes(row.key)) {
      values[row.key as BoardSettingKey] = typeof row.value === 'string' ? row.value : null;
      versions[row.key as BoardSettingKey] = (row.version_id as number | null) ?? null;
    }
  }
  return { settings: values, versions, failed: Boolean(error) };
}
