import type { PasskeyListItem, SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/types/database';

// The experimental Supabase API is confined here. Both supabase-js and the SSR adapter
// are pinned in package.json and pnpm-lock.yaml. Keep this opt-in on the shared browser
// client so a passkey sign-in writes the same cookies as all other sign-in methods.
export const passkeyAuthOptions = { experimental: { passkey: true } } as const;

const LOCAL_ORIGINS = ['http://localhost:3000', 'http://localhost:3100'];
const HOSTED_ORIGIN = 'https://king4trade.com';

export function passkeyOrigins(env: Record<string, string | undefined> = process.env): string[] {
  if (env.PASSKEYS_ENABLED === 'false') return [];
  if (env.APP_ENV === 'local') {
    const url = new URL(env.NEXT_PUBLIC_SUPABASE_URL ?? 'https://invalid.invalid');
    return ['localhost', '127.0.0.1'].includes(url.hostname) ? LOCAL_ORIGINS : [];
  }
  return env.PASSKEYS_ENABLED === 'true' &&
    (env.APP_ENV === 'staging' || env.APP_ENV === 'production')
    ? [HOSTED_ORIGIN]
    : [];
}

export function isPasskeyOrigin(origins: readonly string[]) {
  return typeof window !== 'undefined' && origins.includes(window.location.origin);
}

export function supportsPasskeys() {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    typeof window.PublicKeyCredential === 'function' &&
    Boolean(navigator.credentials)
  );
}

export type Passkey = PasskeyListItem;
type Client = SupabaseClient<Database>;

export const PASSKEY_NAME_MAX = 120;

export function signInWithPasskey(client: Client, captchaToken: string | undefined) {
  return client.auth.signInWithPasskey({ options: { ...(captchaToken && { captchaToken }) } });
}

export function registerPasskey(client: Client) {
  return client.auth.registerPasskey();
}

export function listPasskeys(client: Client) {
  return client.auth.passkey.list();
}

export function renamePasskey(client: Client, id: string, name: string) {
  return client.auth.passkey.update({ passkeyId: id, friendlyName: name.trim() });
}

export function deletePasskey(client: Client, id: string) {
  return client.auth.passkey.delete({ passkeyId: id });
}

/** A cancelled or failed ceremony must always leave the other sign-in choices available. */
export function passkeyError(error: {
  code?: string | undefined;
  message: string;
  status?: number | undefined;
  cause?: unknown;
}): 'cancelled' | 'tooMany' | 'unavailable' | 'secondFactor' | 'human' | 'failed' {
  const code = error.code ?? '';
  if (
    code === 'ERROR_CEREMONY_ABORTED' ||
    (error.cause instanceof Error &&
      ['NotAllowedError', 'AbortError'].includes(error.cause.name)) ||
    /NotAllowedError|AbortError|cancelled|canceled/i.test(error.message)
  )
    return 'cancelled';
  if (error.status === 429 || /rate_limit/.test(code)) return 'tooMany';
  if (code === 'passkey_disabled') return 'unavailable';
  if (code === 'insufficient_aal') return 'secondFactor';
  if (/captcha/.test(`${code} ${error.message}`)) return 'human';
  return 'failed';
}
