import { notFound } from 'next/navigation';

import { supabaseServer } from '@/lib/supabase/server';
import type { Database } from '@/types/database';

import { groupCasinoSettings } from './casino-settings';
import type { HouseSetting } from './house-settings';

type Functions = Database['public']['Functions'];
export type CasinoState = Functions['admin_get_casino_state']['Returns'][number];
export type CasinoGame = Functions['admin_get_casino_games']['Returns'][number];
export type CasinoWheelTable = Functions['admin_get_casino_wheel_tables']['Returns'][number];
export type CasinoStat = Functions['admin_get_casino_demo_stats']['Returns'][number];
export type CasinoAction = Functions['admin_get_casino_actions']['Returns'][number];
export type CasinoRealOverview = Functions['admin_get_casino_real_overview']['Returns'][number];
export type CasinoTopWin = Functions['admin_get_casino_top_wins']['Returns'][number];
export type CasinoCorrection = Functions['admin_get_casino_corrections']['Returns'][number];
export type CasinoFlag = Functions['admin_get_casino_flags']['Returns'][number];
export type CasinoDisclosure = Functions['get_casino_disclosure']['Returns'][number];
export type CasinoDailyCheck = Omit<
  Functions['admin_get_casino_daily_checks']['Returns'][number],
  'games'
> & { games: Partial<Record<'roll' | 'rise' | 'wheel', CasinoDayGame>> };
/** One game's line in a daily check (the database's json). */
export type CasinoDayGame = {
  rounds: number;
  players: number;
  bet: string;
  paid: string;
  house_net: string;
  rtp: string | null;
  rtp_all: string | null;
};
export type CasinoRound = Functions['admin_get_casino_round']['Returns'][number];

/** One round in full, for a dispute. No permission or no round is "not found". */
export async function loadCasinoRound(id: number) {
  const { data, error } = await (
    await supabaseServer()
  ).rpc('admin_get_casino_round', {
    p_round: id,
  });
  if (error?.code === '42501') notFound();
  return { round: data?.[0] ?? null, failed: Boolean(error) };
}

/**
 * Everything the casino admin page shows. Anyone without casino.manage (or without a two-factor
 * session) gets "not found", like the rest of the admin area.
 */
export async function loadCasinoAdmin() {
  const supabase = await supabaseServer();
  const [
    state,
    games,
    tables,
    stats,
    actions,
    settings,
    overview,
    realStats,
    topWins,
    dailyChecks,
    corrections,
    disclosure,
    flags,
  ] = await Promise.all([
    supabase.rpc('admin_get_casino_state'),
    supabase.rpc('admin_get_casino_games'),
    supabase.rpc('admin_get_casino_wheel_tables'),
    supabase.rpc('admin_get_casino_demo_stats'),
    supabase.rpc('admin_get_casino_actions', { p_limit: 20 }),
    supabase.rpc('get_settings'),
    supabase.rpc('admin_get_casino_real_overview'),
    supabase.rpc('admin_get_casino_real_stats'),
    supabase.rpc('admin_get_casino_top_wins', { p_limit: 10 }),
    supabase.rpc('admin_get_casino_daily_checks', { p_limit: 14 }),
    supabase.rpc('admin_get_casino_corrections', { p_limit: 20 }),
    supabase.rpc('get_casino_disclosure'),
    supabase.rpc('admin_get_casino_flags', { p_open_only: false, p_limit: 50 }),
  ]);
  if (state.error?.code === '42501') notFound();
  return {
    state: state.data?.[0] ?? null,
    games: games.data ?? [],
    tables: tables.data ?? [],
    stats: stats.data ?? [],
    actions: actions.data ?? [],
    overview: overview.data?.[0] ?? null,
    realStats: realStats.data ?? [],
    topWins: topWins.data ?? [],
    dailyChecks: (dailyChecks.data ?? []) as CasinoDailyCheck[],
    corrections: corrections.data ?? [],
    disclosure: disclosure.data?.[0] ?? null,
    flags: flags.data ?? [],
    groups: groupCasinoSettings(
      (settings.data ?? [])
        .filter((row) => row.category === 'casino')
        .map((row): HouseSetting => ({
          key: row.key,
          valueType: row.value_type as HouseSetting['valueType'],
          unit: row.unit,
          min: row.min_value,
          max: row.max_value,
          allowsUnlimited: row.allows_unlimited,
          value: row.value,
          version: row.version_id,
        })),
    ),
    failed: Boolean(
      state.error ||
      games.error ||
      tables.error ||
      stats.error ||
      actions.error ||
      settings.error ||
      overview.error ||
      realStats.error ||
      topWins.error ||
      dailyChecks.error ||
      corrections.error ||
      disclosure.error ||
      flags.error,
    ),
  };
}
