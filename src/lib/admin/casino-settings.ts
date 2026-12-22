// Shared by the casino admin page (server) and its forms (browser): no server-only imports here.
import { TradingDecimal as D } from '@/lib/money/trading';

import type { HouseSetting } from './house-settings';

/** The casino values as the page groups them (rules 4 and 9). Anything not listed lands in "other". */
export const CASINO_SETTING_GROUPS = [
  {
    id: 'game',
    keys: [
      'house_edge_percent',
      'default_win_chance_percent',
      'max_multiplier',
      'max_payout_reserve_percent',
      'min_bet',
    ],
  },
  { id: 'reserve', keys: ['reserve_alert_drop_percent', 'reserve_pause_drop_percent'] },
  {
    id: 'flags',
    keys: [
      'flag_luck_min_rounds',
      'flag_luck_odds',
      'flag_bot_bets',
      'flag_bot_spread_ms',
      'flag_wash_window',
      'flag_wash_min_in',
      'flag_wash_out_percent',
    ],
  },
  {
    id: 'safety',
    keys: [
      'limit_raise_wait',
      'reality_check_interval',
      'break_periods',
      'exclusion_periods',
      'session_gap',
      'min_age',
    ],
  },
  { id: 'demo', keys: ['demo_chips', 'demo_reset_period'] },
] as const;

export type CasinoSettingGroup = {
  id: 'game' | 'reserve' | 'flags' | 'safety' | 'demo' | 'other';
  settings: HouseSetting[];
};

const PREFIX = 'casino.';

/** "casino.min_bet" → "min_bet": the name a message key can carry. */
export const casinoSettingName = (key: string) =>
  key.startsWith(PREFIX) ? key.slice(PREFIX.length) : key;

export function groupCasinoSettings(settings: HouseSetting[]): CasinoSettingGroup[] {
  const listed = new Set<string>(CASINO_SETTING_GROUPS.flatMap((g) => g.keys));
  const groups: CasinoSettingGroup[] = CASINO_SETTING_GROUPS.map((group) => ({
    id: group.id,
    settings: group.keys.flatMap((name) =>
      settings.filter((s) => casinoSettingName(s.key) === name),
    ),
  }));
  groups.push({
    id: 'other',
    settings: settings.filter((s) => !listed.has(casinoSettingName(s.key))),
  });
  return groups.filter((group) => group.settings.length > 0);
}

/** A multiplier the way the database accepts it: up to 7 whole digits and 6 decimals. */
const MULTIPLIER = /^(0|[1-9][0-9]{0,6})(\.[0-9]{1,6})?$/;

export type WheelPreview = {
  /** The multipliers in order, as typed. */
  segments: string[];
  /** Sum / count, in percent: what the wheel returns. */
  returnPercent: string;
  /** The share of segments above 1x, in percent. */
  winChance: string;
};

/**
 * What a table of multipliers (comma separated) would return and how often it wins, or null when
 * it is not a list of 2 to 100 multipliers. Display only: the database is the judge.
 */
export function previewWheel(text: string): WheelPreview | null {
  const segments = text.split(/[\s,]+/).filter(Boolean);
  if (segments.length < 2 || segments.length > 100) return null;
  if (!segments.every((segment) => MULTIPLIER.test(segment))) return null;
  const sum = segments.reduce((total, segment) => total.plus(segment), new D(0));
  const above = segments.filter((segment) => new D(segment).gt(1)).length;
  const percent = (value: InstanceType<typeof D>) => value.toDecimalPlaces(6).toString();
  return {
    segments,
    returnPercent: percent(sum.times(100).div(segments.length)),
    winChance: percent(new D(above).times(100).div(segments.length)),
  };
}
