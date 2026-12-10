import type { Database } from '@/types/database';

type Functions = Database['public']['Functions'];

// The generated types mark every returned column as present; these say which can be empty.

/** A market open for personal demo trading (public.get_demo_instruments). */
export type DemoInstrument = Omit<
  Functions['get_demo_instruments']['Returns'][number],
  'price' | 'price_at'
> & {
  /** The last price the engine saw; null before its first run. */
  price: string | null;
  price_at: string | null;
};

/** One of the caller's demo positions (public.get_my_demo_positions). */
export type DemoPosition = Omit<
  Functions['get_my_demo_positions']['Returns'][number],
  | 'close_reason'
  | 'closed_at'
  | 'stop_loss'
  | 'take_profit'
  | 'market_price'
  | 'market_price_at'
  | 'open_pnl'
> & {
  close_reason: 'manual' | 'stop_loss' | 'take_profit' | 'stop_out' | 'reset' | null;
  closed_at: string | null;
  stop_loss: string | null;
  take_profit: string | null;
  market_price: string | null;
  market_price_at: string | null;
  /** The result at the last price the engine saw; null when closed or before any price. */
  open_pnl: string | null;
};

/** The reasons the demo-trading function gives, as the screen explains them. */
export const demoTradingErrors = [
  'bad_input',
  'price_unavailable',
  'feature_closed',
  'instrument_closed',
  'bad_leverage',
  'below_min',
  'above_max',
  'not_enough',
  'too_many',
  'bad_levels',
  'position_closed',
  'part_too_small',
  'signed_out',
  'failed',
] as const;
export type DemoTradingError = (typeof demoTradingErrors)[number];

/** A price as the database writes it ("97123.4500000000"), for reading: "97,123.45". */
export function priceShown(value: string | null): string {
  if (value === null || !/^\d+(\.\d+)?$/.test(value)) return '—';
  const [whole = '0', fraction = ''] = value.split('.');
  const cut = fraction.replace(/0+$/, '').padEnd(2, '0');
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${cut}`;
}
