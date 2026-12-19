import { describe, expect, it } from 'vitest';

import { passkeyError, passkeyOrigins } from './passkeys';

describe('passkey origin policy', () => {
  it('allows only explicitly listed local origins when using local Supabase', () => {
    expect(
      passkeyOrigins({ APP_ENV: 'local', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321' }),
    ).toEqual(['http://localhost:3000', 'http://localhost:3100']);
    expect(
      passkeyOrigins({ APP_ENV: 'local', NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co' }),
    ).toEqual([]);
  });
  it.each(['staging', 'production'])(
    'requires explicit enablement for %s and permits only the canonical origin',
    (APP_ENV) => {
      expect(passkeyOrigins({ APP_ENV })).toEqual([]);
      expect(passkeyOrigins({ APP_ENV, PASSKEYS_ENABLED: 'true' })).toEqual([
        'https://king4trade.com',
      ]);
    },
  );
  it('has an off switch even for local development', () => {
    expect(
      passkeyOrigins({
        APP_ENV: 'local',
        PASSKEYS_ENABLED: 'false',
        NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
      }),
    ).toEqual([]);
  });
});

describe('passkey errors', () => {
  it('recognizes a cancelled browser ceremony and preserves generic failure handling', () => {
    expect(passkeyError({ code: 'ERROR_CEREMONY_ABORTED', message: 'aborted' })).toBe('cancelled');
    expect(
      passkeyError({
        code: 'ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY',
        message: 'not allowed',
        cause: new DOMException('cancelled', 'NotAllowedError'),
      }),
    ).toBe('cancelled');
    expect(
      passkeyError({ code: 'webauthn_verification_failed', message: 'invalid assertion' }),
    ).toBe('failed');
    expect(passkeyError({ code: 'insufficient_aal', message: 'more factors required' })).toBe(
      'secondFactor',
    );
    expect(passkeyError({ status: 429, message: 'rate limited' })).toBe('tooMany');
    expect(passkeyError({ code: 'captcha_failed', message: 'captcha required' })).toBe('human');
  });
});
