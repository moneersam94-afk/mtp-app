// Shared by the admin page (server) and its form (browser): no server-only imports here.

/** The demo settings the admin sets on the demo screen, in the order shown. */
export const demoSettingKeys = [
  'demo.starting_balance',
  'demo.reset_period',
  'demo.performance_fee',
  'demo.summary_after_trades',
  'demo.summary_amount',
  'demo.stop_out_percent',
  'demo.max_open_positions',
  'demo.pending_order_days',
  'demo.challenge_min_hold_minutes',
] as const;
export type DemoSettingKey = (typeof demoSettingKeys)[number];

/** Each setting's current value as text; null when it was never set. */
export type DemoSettings = Record<DemoSettingKey, string | null>;

/**
 * Each setting's current version; null when it was never set. A change names the version it
 * replaces, so two admins never overwrite each other unseen.
 */
export type DemoSettingVersions = Record<DemoSettingKey, number | null>;

export type SiteText = { text_ar: string; text_en: string; updated_at: string };

/** One market's personal demo trading values (public.admin_demo_instruments); empty until set. */
export type DemoInstrumentValues = {
  symbol: string;
  enabled: boolean;
  max_leverage: number | null;
  spread_percent: string | null;
  min_margin: string | null;
  max_margin: string | null;
  open_positions: number;
  updated_at: string;
};

/** "P7D" → "7"; anything else (an admin may have set "P1M" elsewhere) is shown as written. */
export function periodDays(value: string | null): string | null {
  if (value === null) return null;
  const days = /^P([1-9][0-9]*)D$/.exec(value);
  return days?.[1] ?? null;
}
