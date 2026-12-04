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

/**
 * A closed trade's result: each participant's latest line, the corrections, and the proofs
 * with short-lived links (the bucket is private; only an admin can sign them).
 */
export async function loadTradeResult(tradeId: number) {
  const supabase = await supabaseServer();
  const [lines, corrections, proofs] = await Promise.all([
    supabase.rpc('admin_trade_result', { p_trade_id: tradeId }),
    supabase.rpc('admin_trade_corrections', { p_trade_id: tradeId }),
    supabase.rpc('admin_trade_proofs', { p_trade_id: tradeId }),
  ]);
  const paths = (proofs.data ?? []).map((proof) => proof.object_path);
  const signed = paths.length
    ? await supabase.storage.from('trade-proofs').createSignedUrls(paths, PROOF_LINK_SECONDS)
    : { data: [] };
  const urls = new Map((signed.data ?? []).map((item) => [item.path, item.signedUrl]));
  return {
    lines: lines.data ?? [],
    corrections: corrections.data ?? [],
    proofs: (proofs.data ?? []).map((proof) => ({
      ...proof,
      url: urls.get(proof.object_path) ?? null,
    })),
    failed: Boolean(lines.error || corrections.error || proofs.error),
  };
}

/** How long a proof link works: long enough to open it, short enough not to be shared. */
const PROOF_LINK_SECONDS = 600;
