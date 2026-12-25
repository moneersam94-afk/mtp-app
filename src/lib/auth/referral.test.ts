import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  isReferralOutcome,
  parseReferralCode,
  referralOutcomes,
  inviteCode,
  isInvitePath,
} from './referral';

describe('parseReferralCode', () => {
  it('accepts a code in any case, with spaces around it', () => {
    expect(parseReferralCode('K7M2QX9P')).toBe('K7M2QX9P');
    expect(parseReferralCode('  k7m2qx9p ')).toBe('K7M2QX9P');
  });

  it.each([
    null,
    undefined,
    '',
    'K7M2QX9',
    'K7M2QX9PP',
    // Look-alikes are not in the alphabet: 0, 1, I, L, O.
    'K7M2QX90',
    'K7M2QX91',
    'K7M2QXIP',
    'K7M2QXLP',
    'K7M2QXOP',
    'K7M2-X9P',
    "K7M2'--P",
  ])('ignores %s', (value) => {
    expect(parseReferralCode(value)).toBeNull();
  });

  it('uses the same alphabet as the database', () => {
    const migration = readFileSync('supabase/migrations/20261204100000_profiles.sql', 'utf8');
    const alphabet = /alphabet constant text := '([^']+)'/.exec(migration)?.[1];
    expect(alphabet).toHaveLength(31);
    for (const letter of alphabet!) expect(parseReferralCode(letter.repeat(8))).not.toBeNull();
    for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789') {
      if (!alphabet!.includes(letter)) expect(parseReferralCode(letter.repeat(8))).toBeNull();
    }
  });
});

describe('referral outcomes', () => {
  it('match every answer of public.settle_referral', () => {
    const migration = readFileSync('supabase/migrations/20261204100000_profiles.sql', 'utf8');
    const answers = new Set(
      [...migration.matchAll(/outcome := '([a-z_]+)'|return '([a-z_]+)'/g)].map(
        (match) => match[1] ?? match[2],
      ),
    );
    expect([...answers].sort()).toEqual([...referralOutcomes].sort());
  });

  it('rejects anything else', () => {
    expect(isReferralOutcome('bound')).toBe(true);
    expect(isReferralOutcome('error')).toBe(false);
    expect(isReferralOutcome(null)).toBe(false);
  });
});

describe('invitation page', () => {
  it('reads the code from /r/{code}, in any case', () => {
    expect(inviteCode('/r/abcd2345')).toBe('ABCD2345');
    expect(isInvitePath('/r/abcd2345')).toBe(true);
  });
  it('ignores anything that is not one code', () => {
    expect(inviteCode('/r/ABCD234')).toBeNull();
    expect(inviteCode('/r/ABCD2345/x')).toBeNull();
    expect(inviteCode('/real/wallet')).toBeNull();
    expect(isInvitePath('/r/')).toBe(false);
  });
});
