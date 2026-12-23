// Shared by the admin page (server) and its forms (browser): no server-only imports here.

import type { Json } from '@/types/database';

/** One value from public.get_settings (category "house" or "casino"). */
export type HouseSetting = {
  key: string;
  valueType: 'decimal' | 'integer' | 'boolean' | 'duration' | 'country_list' | 'duration_list';
  unit: string | null;
  min: string | null;
  max: string | null;
  allowsUnlimited: boolean;
  /** The current value; null when it was never set. */
  value: Json | null;
  /** The version a change replaces; null for a value set for the first time. */
  version: number | null;
};

/** What the admin types to keep a value that allows it unlimited. */
export const UNLIMITED = 'unlimited';

/** A stored value as its field shows it: numbers and durations as written, countries comma-separated. */
export function settingText(setting: HouseSetting): string {
  const { value } = setting;
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return String(value);
}

// ISO 8601, like the database's own check: P7D, PT15M, P1DT12H.
const DURATION =
  /^P(?!$)([0-9]+Y)?([0-9]+M)?([0-9]+W)?([0-9]+D)?(T(?=[0-9])([0-9]+H)?([0-9]+M)?([0-9]+S)?)?$/;

/**
 * The value to send for what the admin typed, or null when the database would refuse it. The
 * database checks every value again (type, range, format); this only spares a trip.
 */
export function settingValue(setting: HouseSetting, typed: string): Json | null {
  const text = typed.trim();
  if (setting.allowsUnlimited && text.toLowerCase() === UNLIMITED) return UNLIMITED;
  switch (setting.valueType) {
    case 'integer':
      return /^(0|[1-9][0-9]{0,8})$/.test(text) && inRange(setting, text) ? text : null;
    case 'decimal':
      return /^(0|[1-9][0-9]{0,13})(\.[0-9]{1,6})?$/.test(text) && inRange(setting, text)
        ? text
        : null;
    case 'boolean':
      return text === 'true' ? true : text === 'false' ? false : null;
    case 'duration':
      return DURATION.test(text.toUpperCase()) ? text.toUpperCase() : null;
    case 'duration_list': {
      // At least one, distinct: ISO 8601 durations or "permanent", like the database's own check.
      const items = text
        .split(/[\s,]+/)
        .filter(Boolean)
        .map((item) => (item.toLowerCase() === 'permanent' ? 'permanent' : item.toUpperCase()));
      const valid = items.every((item) => item === 'permanent' || DURATION.test(item));
      return items.length > 0 && valid && new Set(items).size === items.length ? items : null;
    }
    case 'country_list': {
      const codes =
        text === ''
          ? []
          : text
              .split(/[\s,]+/)
              .filter(Boolean)
              .map((c) => c.toUpperCase());
      const valid = codes.every((code) => /^[A-Z]{2}$/.test(code));
      return valid && new Set(codes).size === codes.length ? codes : null;
    }
  }
}

function inRange(setting: HouseSetting, text: string): boolean {
  // Compared as decimals written the same way: whole and fraction parts, no floats.
  if (setting.min !== null && compare(text, setting.min) < 0) return false;
  if (setting.max !== null && compare(text, setting.max) > 0) return false;
  return true;
}

/** Compares two non-negative decimals written as text. */
export function compare(a: string, b: string): number {
  const [aw = '0', af = ''] = a.split('.');
  const [bw = '0', bf = ''] = b.split('.');
  const aWhole = aw.replace(/^0+(?=.)/, '');
  const bWhole = bw.replace(/^0+(?=.)/, '');
  if (aWhole.length !== bWhole.length) return aWhole.length < bWhole.length ? -1 : 1;
  if (aWhole !== bWhole) return aWhole < bWhole ? -1 : 1;
  const width = Math.max(af.length, bf.length);
  const aFrac = af.padEnd(width, '0');
  const bFrac = bf.padEnd(width, '0');
  return aFrac === bFrac ? 0 : aFrac < bFrac ? -1 : 1;
}

/** A decimal from the database, shown without trailing zeros ("12.500000" → "12.5"). */
export function decimalText(value: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  return value.includes('.') ? value.replace(/\.?0+$/, '') : value;
}
