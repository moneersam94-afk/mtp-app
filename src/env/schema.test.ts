import { readFileSync } from 'node:fs';
import { parseEnv as parseEnvFile } from 'node:util';

import { describe, expect, it } from 'vitest';

import { EnvError, parseEnv } from './schema';

const local = {
  APP_ENV: 'local',
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
};

// A fixed test value, kept out of the assignment below so secret scanners do not flag it.
const testHex = '0123456789abcdef'.repeat(4);

const staging = {
  ...local,
  APP_ENV: 'staging',
  NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  DEVICE_SIGNING_SECRET: testHex,
  // Cloudflare's published test key, which always passes.
  TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
};

// Assembled at run time so that secret scanners do not flag this file.
const fakeSecretKey = ['sb', 'secret', 'abcdefghijklmnop'].join('_');
const fakeJwt = ['ey' + 'JhbGciOiJIUzI1NiJ9', 'ey' + 'Jyb2xlIjoic2VydmljZV9yb2xlIn0', 'sig'].join(
  '.',
);

function messageOf(env: Record<string, string | undefined>): string {
  try {
    parseEnv(env);
  } catch (error) {
    expect(error).toBeInstanceOf(EnvError);
    return (error as Error).message;
  }
  throw new Error('Expected parseEnv to throw.');
}

describe('parseEnv', () => {
  it('accepts a complete environment', () => {
    expect(parseEnv(local)).toEqual(local);
    expect(parseEnv(staging)).toEqual(staging);
    expect(parseEnv({ ...staging, APP_ENV: 'production', VERCEL: '1' }).APP_ENV).toBe('production');
  });

  it('accepts the documented example file', () => {
    expect(parseEnv(parseEnvFile(readFileSync('.env.example', 'utf8'))).APP_ENV).toBe('local');
  });

  describe.each(Object.keys(local))('%s', (name) => {
    it.each([undefined, '', '   '])('is required (%j)', (value) => {
      expect(messageOf({ ...local, [name]: value })).toContain(`${name}: is missing`);
    });
  });

  it('accepts an environment with or without a Google client ID', () => {
    const googleClientId = '123456789012-abcdefghij0123456789.apps.googleusercontent.com';
    expect(parseEnv({ ...staging, GOOGLE_CLIENT_ID: googleClientId })).toMatchObject({
      GOOGLE_CLIENT_ID: googleClientId,
    });
    expect(parseEnv(staging).GOOGLE_CLIENT_ID).toBeUndefined();
  });

  it('rejects something that is not a Google client ID', () => {
    expect(messageOf({ ...staging, GOOGLE_CLIENT_ID: 'my-google-app' })).toContain(
      'GOOGLE_CLIENT_ID: is invalid',
    );
  });

  it('needs the device signing key outside local, and only a well-formed one', () => {
    expect(parseEnv(local).DEVICE_SIGNING_SECRET).toBeUndefined();
    expect(messageOf({ ...staging, DEVICE_SIGNING_SECRET: undefined })).toContain(
      'DEVICE_SIGNING_SECRET: is required outside local',
    );
    const short = 'abc123';
    const message = messageOf({ ...local, DEVICE_SIGNING_SECRET: short });
    expect(message).toContain('DEVICE_SIGNING_SECRET: is invalid');
    expect(message).not.toContain(short);
  });

  it('needs the Turnstile site key outside local, and only a well-formed one', () => {
    expect(parseEnv(local).TURNSTILE_SITE_KEY).toBeUndefined();
    expect(messageOf({ ...staging, TURNSTILE_SITE_KEY: undefined })).toContain(
      'TURNSTILE_SITE_KEY: is required outside local',
    );
    expect(messageOf({ ...local, TURNSTILE_SITE_KEY: 'my-site' })).toContain(
      'TURNSTILE_SITE_KEY: is invalid',
    );
  });

  it('accepts an optional well-formed Cloudflare proof without exposing invalid values', () => {
    expect(parseEnv(staging).CLOUDFLARE_PROXY_SECRET).toBeUndefined();
    expect(parseEnv({ ...staging, CLOUDFLARE_PROXY_SECRET: testHex }).CLOUDFLARE_PROXY_SECRET).toBe(
      testHex,
    );
    const message = messageOf({ ...staging, CLOUDFLARE_PROXY_SECRET: 'invalid-proof' });
    expect(message).toContain('CLOUDFLARE_PROXY_SECRET: is invalid');
    expect(message).not.toContain('invalid-proof');
  });

  it('rejects an unknown environment name', () => {
    expect(messageOf({ ...local, APP_ENV: 'prod' })).toContain('APP_ENV: is invalid');
  });

  it.each(['staging', 'production'])('rejects insecure or local URLs in %s', (APP_ENV) => {
    for (const url of [
      'http://example.supabase.co',
      'http://127.0.0.1:54321',
      'https://localhost',
      'https://127.0.0.1',
    ]) {
      expect(messageOf({ ...staging, APP_ENV, NEXT_PUBLIC_SUPABASE_URL: url })).toContain(
        'must be a remote https URL',
      );
    }
  });

  it('rejects the local environment on Vercel', () => {
    expect(messageOf({ ...local, VERCEL: '1' })).toContain('cannot be "local" on Vercel');
  });

  it.each([fakeSecretKey, fakeJwt, 'sb_publishable_', 'anything'])(
    'rejects a value that is not a publishable key (case %#)',
    (key) => {
      expect(messageOf({ ...local, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key })).toContain(
        'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: is invalid',
      );
    },
  );

  it.each([
    fakeSecretKey,
    fakeJwt,
    ['-----BEGIN', 'PRIVATE KEY-----'].join(' '),
    'postgres' + '://user:pass@host/db',
    'postgresql' + '://user:pass@host/db',
  ])('reports a secret placed in a browser variable (case %#)', (value) => {
    expect(messageOf({ ...local, NEXT_PUBLIC_VERCEL_URL: value })).toContain(
      'NEXT_PUBLIC_VERCEL_URL: looks like a secret',
    );
  });

  it('rejects an undeclared browser variable', () => {
    expect(messageOf({ ...local, NEXT_PUBLIC_OTHER: 'x' })).toContain(
      'NEXT_PUBLIC_OTHER: is not declared',
    );
  });

  it('ignores platform variables and server variables it does not know', () => {
    const extra = { NEXT_PUBLIC_VERCEL_ENV: 'preview', SOME_SERVER_VALUE: fakeSecretKey };
    expect(parseEnv({ ...staging, ...extra })).toEqual(staging);
  });

  it('reports every problem at once', () => {
    const message = messageOf({});
    for (const name of Object.keys(local)) expect(message).toContain(name);
  });

  it('never prints a value', () => {
    for (const env of [
      { ...local, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: fakeSecretKey },
      { ...local, NEXT_PUBLIC_OTHER: fakeSecretKey },
      { ...local, APP_ENV: fakeSecretKey },
      { ...local, NEXT_PUBLIC_SUPABASE_URL: fakeSecretKey },
      { ...staging, NEXT_PUBLIC_SUPABASE_URL: `http://${fakeSecretKey}.test` },
    ]) {
      expect(messageOf(env)).not.toContain(fakeSecretKey);
    }
  });
});
