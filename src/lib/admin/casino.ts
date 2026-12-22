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

/**
 * Everything the casino admin page shows. Anyone without casino.manage (or without a two-factor
 * session) gets "not found", like the rest of the admin area.
 */
export async function loadCasinoAdmin() {
  const supabase = await supabaseServer();
  const [state, games, tables, stats, actions, settings] = await Promise.all([
    supabase.rpc('admin_get_casino_state'),
    supabase.rpc('admin_get_casino_games'),
    supabase.rpc('admin_get_casino_wheel_tables'),
    supabase.rpc('admin_get_casino_demo_stats'),
    supabase.rpc('admin_get_casino_actions', { p_limit: 20 }),
    supabase.rpc('get_settings'),
  ]);
  if (state.error?.code === '42501') notFound();
  return {
    state: state.data?.[0] ?? null,
    games: games.data ?? [],
    tables: tables.data ?? [],
    stats: stats.data ?? [],
    actions: actions.data ?? [],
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
      state.error || games.error || tables.error || stats.error || actions.error || settings.error,
    ),
  };
}
