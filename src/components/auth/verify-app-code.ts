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
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) return 'wrong';
  const factors = data.totp.filter((factor) => !onlyFactorId || factor.id === onlyFactorId);

  for (const factor of factors) {
    const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({
      factorId: factor.id,
      code,
    });
    if (!verifyError) return 'ok';
    if (verifyError.status === 429) return 'too-many';
  }
  return 'wrong';
}
