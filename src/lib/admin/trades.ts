import { parseUsdt } from '@/lib/money';

/** What the admin sees when the database refuses an action on a trade. */
export type AdminErrorKey =
  | 'generic'
  | 'notAvailable'
  | 'invalid'
  | 'conflict'
  | 'freshCode'
  | 'codeTaken'
  | 'overLimit'
  | 'sameResult'
  | 'tooLate'
  | 'alreadyCorrected'
  | 'noDifference'
  | 'solvency'
  | 'missingValues'
  | 'wheelInvalid'
  | 'ownerOnly'
  | 'notPaused'
  | 'notEnoughReserve'
  | 'badText'
  | 'badEvidence'
  | 'badInput'
  | 'notFound'
  | 'alreadyReviewed'
  | 'accountClosed'
  | 'aboveMaxMultiplier';

/**
 * The database's error codes for trade actions (supabase/migrations/..._trades.sql):
 * PT503 a closed feature or the kill switch, PT409 a trade that is no longer in the right
 * state, 23505 a code already used by an open trade, 22023 values it refuses, 42501 a
 * missing permission or a two-factor code that is not fresh. Closing a trade adds two
 * machine keys in the hint: over_limit (a loss past the max-loss without a reason) and
 * same_result (a correction to the result the trade already has).
 */
export function adminErrorKey(
  error: { code?: string; message?: string; hint?: string } | null,
): AdminErrorKey {
  switch (error?.code) {
    case 'PT503':
      // A casino game cannot be switched on while a demo value is unset (step 5c-6).
      return error.hint === 'missing' ? 'missingValues' : 'notAvailable';
    case 'PT409':
      switch (error.hint) {
        case 'same_result':
          return 'sameResult';
        // Personal trading (step 5b): a correction too late, twice or to the same result, and
        // a reserve surplus that would leave the stress test uncovered.
        case 'too_late':
          return 'tooLate';
        case 'already_corrected':
          return 'alreadyCorrected';
        case 'no_difference':
          return 'noDifference';
        // The real-money casino (step 5c-5b): resume without a pause, a round that is not there.
        case 'not_paused':
          return 'notPaused';
        case 'not_found':
          return 'notFound';
        case 'already_reviewed':
          return 'alreadyReviewed';
        // A held deposit whose account was closed (admin powers, part 6).
        case 'account_closed':
          return 'accountClosed';
        case 'solvency':
          return 'solvency';
        default:
          return 'conflict';
      }
    case '23505':
      return 'codeTaken';
    case '22023':
      if (error.hint === 'over_limit') return 'overLimit';
      // A wheel table that does not return exactly 100 - edge (step 5c-6).
      switch (error.hint) {
        case 'wheel_invalid':
        case 'wheel_segments':
          return 'wheelInvalid';
        case 'not_enough_reserve':
          return 'notEnoughReserve';
        case 'bad_text':
          return 'badText';
        case 'bad_evidence':
          return 'badEvidence';
        case 'bad_input':
          return 'badInput';
        case 'above_max_multiplier':
          return 'aboveMaxMultiplier';
        default:
          return 'invalid';
      }
    case '42501':
      if (error.hint === 'owner_only') return 'ownerOnly';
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

// A percent with at most four decimals, like the database's private.parse_result_percent.
const RESULT_PATTERN = /^-?(0|[1-9][0-9]{0,4})(\.[0-9]{1,4})?$/;

/** A trade's result as the database accepts it: a percent, four decimals at most, never below -100. */
export function isResultPercent(value: string): boolean {
  return RESULT_PATTERN.test(value) && parseUsdt(value).gte(-100);
}

/** A loss larger than the declared max-loss: closing then needs a reason. */
export function isOverLimit(result: string, maxLossPercent: string): boolean {
  return isResultPercent(result) && parseUsdt(result).neg().gt(parseUsdt(maxLossPercent));
}

/** The files a proof can be, by type, with the extension the database expects. */
export const PROOF_TYPES: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

/** The bucket's own limit: 10 MB. */
export const PROOF_MAX_BYTES = 10 * 1024 * 1024;

/** Where a proof goes: the trade's own folder, under a random name. Null when the file can't be one. */
export function proofPath(
  tradeId: number,
  file: { type: string; size: number },
  name: string,
): string | null {
  const extension = PROOF_TYPES[file.type];
  if (!extension || file.size === 0 || file.size > PROOF_MAX_BYTES) return null;
  return `${tradeId}/${name}.${extension}`;
}
