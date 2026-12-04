import type { Database } from '@/types/database';

type Functions = Database['public']['Functions'];

// The generated types mark every returned column as present; these say which can be empty.

/** A trade as a subscriber sees it before joining (public.get_trade_cards). */
export type TradeCard = Omit<
  Functions['get_trade_cards']['Returns'][number],
  'my_amount' | 'my_allowed' | 'note_ar' | 'note_en'
> & {
  /** What this user put in; null until they join. */
  my_amount: string | null;
  /** The most this user can put in now; null once they joined. */
  my_allowed: string | null;
  note_ar: string | null;
  note_en: string | null;
};

/** The level, quota and fee joining would use now (public.get_my_trading_limits). */
export type TradingLimits = Omit<
  Functions['get_my_trading_limits']['Returns'][number],
  'weekly_trades' | 'level_trade_cap'
> & {
  /** Null when the level has no weekly limit. */
  weekly_trades: number | null;
  /** Null when the level has no per-trade limit. */
  level_trade_cap: string | null;
};

/** A trade the subscriber joined (public.get_my_trades). */
export type MyTrade = Omit<
  Functions['get_my_trades']['Returns'][number],
  'closed_at' | 'result_percent' | 'profit' | 'loss' | 'fee' | 'net' | 'returned'
> & {
  /** All null until the trade closes; then the latest result, after any correction. */
  closed_at: string | null;
  result_percent: string | null;
  profit: string | null;
  loss: string | null;
  fee: string | null;
  net: string | null;
  returned: string | null;
};

/** Auto-participation as the subscriber set it (public.get_my_auto_participation). */
export type AutoSettings = Omit<
  Functions['get_my_auto_participation']['Returns'][number],
  'instruments'
> & {
  /** Null means every instrument. */
  instruments: string[] | null;
};
