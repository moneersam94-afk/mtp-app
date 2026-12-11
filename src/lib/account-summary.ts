import { cache } from 'react';

import type { KycStatus } from '@/lib/kyc';
import { readMyProfile, type MyProfile } from '@/lib/my-profile';
import { supabaseServer } from '@/lib/supabase/server';

export type AccountSummary = {
  profile: MyProfile | null;
  /** Null when it could not be read: the screens then leave the status out. */
  kyc: KycStatus | null;
  /** Null when the sign-in methods could not be read. */
  methods: { hasPassword: boolean; hasEmail: boolean; googleEmail: string | null } | null;
  /** Whether an authenticator app is set up; null when it could not be read. */
  twoFactor: boolean | null;
  level: string | null;
  teamRank: string | null;
};

/**
 * What the account and settings screens show about the signed-in account (redesign step
 * 10), read once per request however many layouts and pages ask. Every part is read on its
 * own, so one that fails leaves only its own line out.
 */
export const readAccountSummary = cache(async (): Promise<AccountSummary> => {
  const supabase = await supabaseServer();
  const [profile, kyc, methods, factors, limits, team] = await Promise.all([
    readMyProfile(),
    supabase.rpc('get_my_kyc'),
    supabase.rpc('get_my_sign_in_methods'),
    supabase.auth.mfa.listFactors(),
    supabase.rpc('get_my_trading_limits'),
    supabase.rpc('get_my_team'),
  ]);
  const method = methods.data?.[0];
  return {
    profile,
    kyc: (kyc.data?.[0]?.status as KycStatus | undefined) ?? null,
    methods: method
      ? {
          hasPassword: method.has_password,
          hasEmail: method.has_email,
          googleEmail: method.google_email ?? null,
        }
      : null,
    // Only a verified factor protects the account; one left half set up does not.
    twoFactor: factors.error ? null : factors.data.totp.length > 0,
    level: limits.data?.[0]?.level ?? null,
    teamRank: team.data?.[0]?.team_rank ?? null,
  };
});
