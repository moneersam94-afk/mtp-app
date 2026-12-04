import { notFound } from 'next/navigation';

import { supabaseServer } from '@/lib/supabase/server';
import type { Database } from '@/types/database';

export type AdminTrade = Database['public']['Functions']['admin_list_trades']['Returns'][number];
export type Instrument = Database['public']['Functions']['get_instruments']['Returns'][number];

/**
 * The trades an admin manages: all of them, or one. Anyone without the permission (or
 * without a two-factor session) gets "not found", so the admin area does not announce
 * itself.
 */
export async function loadAdminTrades(tradeId?: number) {
  const supabase = await supabaseServer();
  const [trades, instruments] = await Promise.all([
    supabase.rpc('admin_list_trades', tradeId === undefined ? {} : { p_trade_id: tradeId }),
    supabase.rpc('get_instruments'),
  ]);
  if (trades.error?.code === '42501') notFound();
  return {
    trades: trades.data ?? [],
    instruments: instruments.data ?? [],
    failed: Boolean(trades.error || instruments.error),
  };
}
