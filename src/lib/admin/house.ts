import { notFound } from 'next/navigation';

import { supabaseServer } from '@/lib/supabase/server';
import type { Database, Json } from '@/types/database';

import { type HouseSetting } from './house-settings';

type Functions = Database['public']['Functions'];
export type HousePosition = Functions['admin_list_house_positions']['Returns'][number];
export type HouseAction = Functions['admin_list_house_actions']['Returns'][number];

/** One instrument's line in the house's book (private.house_book). */
export type HouseBookLine = {
  symbol: string;
  net: string;
  price: string | null;
  exposure: string;
  cap: string | null;
  stressed: string;
};

/** What public.admin_house_overview returns. Amounts are exact decimals written as text. */
export type HouseOverview = {
  master_on: boolean;
  kill_on: boolean;
  global_kill: boolean;
  maintenance_now: boolean;
  reduce_only: boolean;
  reduce_only_symbols: string[];
  auto_reduce_only: boolean;
  auto_reduce_only_symbols: string[];
  missing: string[];
  reserve: string;
  owner_capital: string | null;
  unrealised: string;
  stress_loss: string | null;
  total_exposure: string;
  book: HouseBookLine[];
  markets: {
    symbol: string;
    agreed_price: string | null;
    agreed_at: string | null;
    problem: string | null;
    checked_at: string | null;
  }[];
  alerts: { kind: string; symbol: string | null; level: string; started_at: string }[];
  outages: { symbol: string; problem: string; started_at: string }[];
  open_positions: number;
  pending_orders: number;
  last_check: {
    day: string;
    unrealised: string;
    reserve: string;
    assets: string;
    user_balances: string;
    problems: string[];
  } | null;
  disclosure: { version: number; published_at: string } | null;
};

/** What public.admin_house_setup returns: the values the forms start from. */
export type HouseSetup = {
  instruments: {
    symbol: string;
    enabled: boolean;
    max_leverage: number | null;
    spread_percent: string | null;
    min_margin: string | null;
    max_margin: string | null;
    exposure_cap: string | null;
  }[];
  second_source: 'okx' | 'coinbase' | null;
  quiz_id: number | null;
  maintenance: { id: number; starts_at: string; ends_at: string; reason: string }[];
};

/**
 * Everything the personal trading panel shows. Anyone without house.manage (or without a
 * two-factor session) gets "not found", like the rest of the admin area.
 */
export async function loadHouseAdmin() {
  const supabase = await supabaseServer();
  const [overview, setup, open, closed, actions, settings] = await Promise.all([
    supabase.rpc('admin_house_overview'),
    supabase.rpc('admin_house_setup'),
    supabase.rpc('admin_list_house_positions', { p_open: true, p_limit: 100 }),
    supabase.rpc('admin_list_house_positions', { p_open: false, p_limit: 50 }),
    supabase.rpc('admin_list_house_actions', { p_limit: 30 }),
    supabase.rpc('get_settings'),
  ]);
  if (overview.error?.code === '42501') notFound();
  return {
    overview: (overview.data ?? null) as HouseOverview | null,
    setup: (setup.data ?? null) as HouseSetup | null,
    open: open.data ?? [],
    closed: closed.data ?? [],
    actions: actions.data ?? [],
    settings: (settings.data ?? [])
      .filter((row) => row.category === 'house')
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
    failed: Boolean(
      overview.error ||
      setup.error ||
      open.error ||
      closed.error ||
      actions.error ||
      settings.error,
    ),
  };
}

/** One position's whole record (public.admin_get_house_position), for a dispute. */
export type HousePositionRecord = {
  // Every number arrives as text (private.house_text_numbers), ids included.
  position: Record<string, Json> & {
    id: string;
    symbol: string;
    side: 'buy' | 'sell';
    leverage: string;
    initial_margin: string;
    entry_price: string;
    spread_percent: string;
    status: string;
    opened_at: string;
  };
  username: string | null;
  open_check: Record<string, Json> | null;
  open_candle: Record<string, Json> | null;
  order: Record<string, Json> | null;
  closes: (Record<string, Json> & {
    id: string;
    reason: string;
    size: string;
    margin: string;
    price: string;
    pnl: string;
    created_at: string;
    check: Record<string, Json> | null;
    candle: Record<string, Json> | null;
    correction:
      (Record<string, Json> & { difference: string; moved: string; house_bears: string }) | null;
    correctable_until: string | null;
  })[];
};

export async function loadHousePosition(id: number) {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('admin_get_house_position', { p_position: id });
  if (error?.code === '42501') notFound();
  if (error?.code === 'PT409') notFound();
  return { record: (data ?? null) as HousePositionRecord | null, failed: Boolean(error) };
}
