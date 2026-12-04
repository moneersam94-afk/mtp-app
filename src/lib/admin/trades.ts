/** What the admin sees when the database refuses an action on a trade. */
export type AdminErrorKey =
  'generic' | 'notAvailable' | 'invalid' | 'conflict' | 'freshCode' | 'codeTaken';

/**
 * The database's error codes for trade actions (supabase/migrations/..._trades.sql):
 * PT503 a closed feature or the kill switch, PT409 a trade that is no longer in the right
 * state, 23505 a code already used by an open trade, 22023 values it refuses, 42501 a
 * missing permission or a two-factor code that is not fresh.
 */
export function adminErrorKey(error: { code?: string; message?: string } | null): AdminErrorKey {
  switch (error?.code) {
    case 'PT503':
      return 'notAvailable';
    case 'PT409':
      return 'conflict';
    case '23505':
      return 'codeTaken';
    case '22023':
      return 'invalid';
    case '42501':
      return error.message?.includes('fresh two-factor') ? 'freshCode' : 'generic';
    default:
      return 'generic';
  }
}

/**
 * A positive decimal, written the way the database accepts it: digits, an optional point
 * and at most `decimals` decimals. The database checks it again; this only spares a trip.
 */
export function isPositiveDecimal(value: string, decimals: number): boolean {
  const pattern = new RegExp(`^(0|[1-9][0-9]{0,13})(\\.[0-9]{1,${decimals}})?$`);
  return pattern.test(value) && /[1-9]/.test(value);
}

/** A reason the database accepts: at least three characters once trimmed. */
export const isReason = (value: string) => value.trim().length >= 3;

/** The value of a datetime-local field (the person's own time) as a UTC instant. */
export function localInputToIso(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
