import { describe, expect, it } from 'vitest';

import { readSigningKey, signDeviceSignal, signedText } from './device-signal';

// The fixed test value both sides sign with (supabase/tests/devices.test.sql uses it too).
const testHex = '0123456789abcdef'.repeat(4);
const signal = {
  userId: '00000000-0000-4000-8000-0000000008e2',
  device: '00000000-0000-4000-8000-000000000950',
  fingerprint: 'ab'.repeat(32),
  ip: '203.0.113.7',
  country: 'JO',
  issuedAt: 1700000000,
};

describe('the signing key', () => {
  it('is 64 lowercase hex digits', () => {
    expect(readSigningKey(testHex)).toBe(testHex);
    expect(readSigningKey(testHex.toUpperCase())).toBeNull();
    expect(readSigningKey(testHex.slice(1))).toBeNull();
    expect(readSigningKey(undefined)).toBeNull();
  });
});

describe('a device signal', () => {
  it('is signed in the order the database rebuilds it', () => {
    expect(signedText(signal)).toBe(
      `v1|${signal.userId}|${signal.device}|${'ab'.repeat(32)}|203.0.113.7|JO|1700000000`,
    );
    expect(signedText({ ...signal, fingerprint: null, ip: null, country: null })).toBe(
      `v1|${signal.userId}|${signal.device}||||1700000000`,
    );
  });

  // The same text and key as supabase/tests/devices.test.sql: both sides sign alike.
  it('carries the signature the database expects', async () => {
    expect(await signDeviceSignal(testHex, signal)).toBe(
      'cd711edab09fd02dfac116637fb141b545454cd09d84caf06ae75324a7be84ae',
    );
  });
});
