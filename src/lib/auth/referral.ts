/**
 * The referral code from an invitation link (?ref=...). It is kept in a cookie for 30 days
 * so that a visitor who signs up later is still bound to the person who invited them.
 * The database decides whether the code is valid; this only filters out junk.
 */
export const REFERRAL_COOKIE = 'ref';

export const REFERRAL_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

// The alphabet of the database (supabase/migrations/20261204100000_profiles.sql).
const CODE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/;

export function parseReferralCode(value: string | null | undefined): string | null {
  const code = value?.trim().toUpperCase() ?? '';
  return CODE.test(code) ? code : null;
}

/** The invitation page, /r/{code} (task 1.13). */
const INVITE_PATH = /^\/r\/([^/]{1,20})$/;

export function isInvitePath(path: string): boolean {
  return INVITE_PATH.test(path);
}

/** The code in an invitation page's address, if it is one. */
export function inviteCode(path: string): string | null {
  return parseReferralCode(INVITE_PATH.exec(path)?.[1]);
}

/** What the database answered; see public.settle_referral. */
export const referralOutcomes = [
  'bound',
  'none',
  'invalid',
  'self',
  'too_late',
  'already_settled',
] as const;
export type ReferralOutcome = (typeof referralOutcomes)[number];

export function isReferralOutcome(value: unknown): value is ReferralOutcome {
  return referralOutcomes.includes(value as ReferralOutcome);
}
