import type { HouseCommand } from '../../supabase/functions/_shared/house-trading';
import type { HouseSymbol } from '../../supabase/functions/_shared/house-prices';

export type { HouseSymbol };
export type Quote = {
  mid: string;
  ask: string;
  bid: string;
  at: string;
  source: string;
  ttl: number;
};
export type Market = {
  symbol: HouseSymbol;
  enabled: boolean;
  reason: 'feature_closed' | 'maintenance' | 'paused' | 'reduce_only' | 'instrument_closed' | null;
  max_leverage: number | null;
  min_margin: string | null;
  max_margin: string | null;
  spread_percent: string | null;
  stop_out_percent: string | null;
  max_deviation_percent: string | null;
  pending_order_days: number | null;
  quote: Quote | null;
};
type Trade = {
  id: number;
  symbol: HouseSymbol;
  side: 'buy' | 'sell';
  margin: string;
  leverage: number;
  spread_percent: string;
  stop_loss: string | null;
  take_profit: string | null;
};
export type HouseOrder = Trade & {
  status: 'pending' | 'cancelled' | 'expired' | 'filled';
  order_type: 'limit' | 'stop';
  level: string;
  placed_at: string;
  expires_at: string | null;
  ended_at: string | null;
};
export type HouseClose = {
  id: number;
  margin: string;
  size: string;
  price: string;
  pnl: string;
  reason: 'manual' | 'stop_loss' | 'take_profit' | 'stop_out';
  created_at: string;
  correction: {
    new_pnl: string;
    difference: string;
    moved: string;
    house_bears: string;
    reason: string;
    evidence: string;
    created_at: string;
  } | null;
};
export type HousePosition = Trade & {
  status: 'open' | 'closed';
  initial_margin: string;
  entry_price: string;
  stop_out_price: string;
  size: string;
  opened_at: string;
  closed_at: string | null;
  order_id: number | null;
  closes: HouseClose[];
};
export type HouseAction =
  | HouseCommand
  | { action: 'cancel'; order: number }
  | { action: 'levels'; position: number; stopLoss: string | null; takeProfit: string | null }
  | { action: 'accept'; version: number };
export type Controls = { busy: boolean; run: (command: HouseAction) => Promise<boolean> };
export type HouseTicketProps = Controls & { market: Market; available: string };
export type HouseBookProps = Controls & {
  markets: Market[];
  positions: HousePosition[];
  orders: HouseOrder[];
};

export type Disclosure = {
  version: number;
  body_ar: string;
  body_en: string;
  published_at: string;
};
export type HouseDesk = {
  account: string;
  countries_set: boolean;
  available: string;
  held: string;
  eligibility: ('kyc' | 'age' | 'country' | 'quiz' | 'acknowledgement' | 'suspended')[];
  quiz: number | null;
  min_age: string | null;
  disclosure: (Disclosure & { accepted_at: string | null }) | null;
  markets: Market[];
  positions: HousePosition[];
  orders: HouseOrder[];
};
export function canOpen(market: Market, desk: HouseDesk) {
  return (
    market.enabled &&
    (market.reason === null || market.reason === 'reduce_only') &&
    desk.eligibility.length === 0 &&
    !!desk.disclosure?.accepted_at
  );
}
export function verifiedQuote(
  value: unknown,
  spread: string | null,
  elapsed: number,
): Quote | null {
  if (!value || typeof value !== 'object' || !spread || elapsed < 0) return null;
  const q = value as Partial<Quote> & { spread?: unknown };
  if (
    q.spread !== spread ||
    typeof q.ttl !== 'number' ||
    !Number.isSafeInteger(q.ttl) ||
    q.ttl <= elapsed ||
    (q.source !== 'okx' && q.source !== 'coinbase') ||
    !q.at ||
    !Number.isFinite(Date.parse(q.at)) ||
    ![q.mid, q.ask, q.bid].every(
      (n) => typeof n === 'string' && /^\d+(\.\d{1,10})?$/.test(n) && /[1-9]/.test(n),
    )
  )
    return null;
  return { ...(q as Quote), ttl: q.ttl - elapsed };
}
