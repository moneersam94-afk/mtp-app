// Crown Roll as the screens show it (docs/rules/casino.md §2.1). Everything here is display
// only: the database decides every real result, win and payout. Amounts stay exact decimals.
import { parseUsdt } from '@/lib/money';
import { formatUsdt } from '@/lib/money/format';
import { TradingDecimal as D } from '@/lib/money/trading';

/** What get_casino_demo_roll_terms returns: percents and amounts as exact text. */
export type RollTerms = {
  open: boolean;
  house_edge: string;
  max_multiplier: string;
  min_chance: string;
  max_chance: string;
  default_chance: string;
  min_bet: string;
};

/** A result or threshold in hundredths (4000) as shown (40.00). */
export const hundredthsText = (hundredths: number) =>
  `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, '0')}`;

/** "40", "7.5" or "0.01" as hundredths, or null when it is not a number with up to 2 decimals. */
export function toHundredths(text: string): number | null {
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text)) return null;
  return D(text).times(100).toNumber();
}

/** Under X% wins below X x 100; Over X% wins above 9999 - X x 100 (the same chance). */
export function thresholdFor(chanceHundredths: number, over: boolean): number {
  return over ? 9999 - chanceHundredths : chanceHundredths;
}

/** The chance as hundredths, only when the terms allow it. */
export function allowedChance(text: string, terms: RollTerms): number | null {
  const hundredths = toHundredths(text);
  if (hundredths === null) return null;
  const chance = D(hundredths).div(100);
  return chance.gte(terms.min_chance) && chance.lte(terms.max_chance) ? hundredths : null;
}

/** (100 - edge) / chance, to 6 decimals, and the payout for a bet. Null when there is no bet. */
export function previewRoll(
  terms: RollTerms,
  chanceHundredths: number,
  bet: string | null,
): { multiplier: string; payout: string | null } {
  const multiplier = D(100).minus(terms.house_edge).div(D(chanceHundredths).div(100));
  return {
    multiplier: multiplier.toDecimalPlaces(6).toFixed(6),
    payout: bet === null ? null : D(bet).times(multiplier).toDecimalPlaces(6).toFixed(6),
  };
}

/** A bet is a plain decimal with up to 6 decimals, at least the minimum and within the chips. */
export function betProblem(
  bet: string,
  terms: { min_bet: string },
  chips: string,
): 'format' | 'min' | 'chips' | null {
  if (!/^(0|[1-9]\d{0,13})(\.\d{1,6})?$/.test(bet)) return 'format';
  if (D(bet).lt(terms.min_bet)) return 'min';
  return D(bet).gt(chips) ? 'chips' : null;
}

/** Chips as text: "exact" for bets and payouts, "short" for the balance (two decimals, cut). */
export const chipsText = (amount: string, precision: 'exact' | 'short' = 'exact') =>
  formatUsdt(parseUsdt(amount), precision).text;
