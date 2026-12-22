// Crown Rise and Royal Wheel as the screens show them (docs/rules/casino.md). Display only:
// the database decides every real stop, segment, win and payout. Amounts stay exact decimals.
import { TradingDecimal as D } from '@/lib/money/trading';

/** What get_casino_demo_rise_terms returns. */
export type RiseTerms = {
  open: boolean;
  house_edge: string;
  min_target: string;
  max_target: string;
  default_target: string;
  min_bet: string;
};

/** One usable row of get_casino_demo_wheel_terms. */
export type WheelTable = {
  open: boolean;
  min_bet: string;
  table_id: number;
  segments: string[];
  win_chance: string;
};

/** A target with up to 6 decimals, inside the terms, or null. */
export function allowedTarget(text: string, terms: RiseTerms): string | null {
  if (!/^\d{1,3}(\.\d{1,6})?$/.test(text)) return null;
  const target = D(text);
  return target.gte(terms.min_target) && target.lte(terms.max_target) ? text : null;
}

/** Chance (100 - edge) / target in percent and the payout of a winning bet, to 6 decimals. */
export function previewRise(
  terms: RiseTerms,
  target: string,
  bet: string | null,
): { chance: string; payout: string | null } {
  return {
    chance: D(100).minus(terms.house_edge).div(target).toDecimalPlaces(6).toFixed(6),
    payout: bet === null ? null : D(bet).times(target).toDecimalPlaces(6).toFixed(6),
  };
}

/** What each segment of a wheel would pay for a bet, in draw order. */
export const wheelPayouts = (segments: string[], bet: string): string[] =>
  segments.map((multiplier) => D(bet).times(multiplier).toDecimalPlaces(6).toFixed(6));
