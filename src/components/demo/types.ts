import type { Database } from '@/types/database';

type Functions = Database['public']['Functions'];

// The generated types mark every returned column as present; these say which can be empty.

/** The caller's demo balances (public.get_my_demo_wallet). */
export type DemoWallet = Functions['get_my_demo_wallet']['Returns'][number];

/** A trade as the demo space shows it (public.get_demo_trade_cards). */
export type DemoTradeCard = Omit<
  Functions['get_demo_trade_cards']['Returns'][number],
  'my_amount' | 'my_allowed' | 'note_ar' | 'note_en'
> & {
  /** What the caller put in demo; null until they join. */
  my_amount: string | null;
  /** The most the caller can put in now; null once they joined. */
  my_allowed: string | null;
  note_ar: string | null;
  note_en: string | null;
};

/** One demo movement (public.get_my_demo_history). */
export type DemoMovement = Omit<
  Functions['get_my_demo_history']['Returns'][number],
  'instrument' | 'code'
> & {
  instrument: string | null;
  code: string | null;
};

/** The "if it were real" summary and the weekly comparison (public.get_my_demo_summary). */
export type DemoSummary = Omit<
  Functions['get_my_demo_summary']['Returns'][number],
  'needed' | 'amount' | 'if_real_net' | 'note_ar' | 'note_en' | 'level' | 'level_weekly_trades'
> & {
  /** All null while the summary is closed. */
  needed: number | null;
  amount: string | null;
  if_real_net: string | null;
  note_ar: string | null;
  note_en: string | null;
  /** Null when the level settings are missing. */
  level: string | null;
  /** Null when the level has no weekly limit, or the level is unknown. */
  level_weekly_trades: number | null;
};
