'use server';

import { cookies } from 'next/headers';

import { isReferralOutcome, REFERRAL_COOKIE, type ReferralOutcome } from '@/lib/auth/referral';
import { supabaseServer } from '@/lib/supabase/server';

/**
 * Runs right after every sign-in. For a new account it binds the referrer from the code
 * the visitor saw in the form; for an existing account the database answers
 * "already_settled" and nothing changes. The database alone decides.
 */
export async function settleReferral(code: string): Promise<ReferralOutcome | 'error'> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('settle_referral', { p_code: code });
  if (error || !isReferralOutcome(data)) return 'error';
  // The question is settled for good, so the invitation has done its job.
  (await cookies()).delete(REFERRAL_COOKIE);
  return data;
}
