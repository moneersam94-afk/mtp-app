import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Checks a code from an authenticator app. An account may have two devices (a phone and a
 * backup), each with its own key, so the code is tried against each until one accepts it.
 * Passing raises the session to the second level (aal2) and records the time, which the
 * database reads for sensitive actions.
 */
export async function verifyAppCode(
  supabase: SupabaseClient,
  code: string,
  onlyFactorId?: string,
): Promise<'ok' | 'wrong' | 'too-many'> {
  // One named device: also one that is still being added, which the list leaves out.
  let factorIds = onlyFactorId ? [onlyFactorId] : [];
  if (!onlyFactorId) {
    const { data, error } = await supabase.auth.mfa.listFactors();
    if (error) return 'wrong';
    factorIds = data.totp.map((factor) => factor.id);
  }

  for (const factorId of factorIds) {
    const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
    if (!verifyError) return 'ok';
    if (verifyError.status === 429) return 'too-many';
  }
  return 'wrong';
}
