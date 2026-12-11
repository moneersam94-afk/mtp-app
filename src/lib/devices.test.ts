import { describe, expect, it } from 'vitest';

import {
  clientAddress,
  clientCountry,
  fingerprintSource,
  readDeviceId,
  readFingerprint,
  seenMark,
  toHex,
} from './devices';

describe('the device cookies', () => {
  it('take only the device id the app made', () => {
    expect(readDeviceId('0f8fad5b-d9cb-469f-a165-70867728950e')).toBe(
      '0f8fad5b-d9cb-469f-a165-70867728950e',
    );
    expect(readDeviceId('0F8FAD5B-D9CB-469F-A165-70867728950E')).toBeNull();
    expect(readDeviceId('not-a-uuid')).toBeNull();
    expect(readDeviceId(undefined)).toBeNull();
  });

  it('take a fingerprint of 64 hex digits', () => {
    expect(readFingerprint('ab'.repeat(32))).toBe('ab'.repeat(32));
    expect(readFingerprint('ab'.repeat(31))).toBeNull();
    expect(readFingerprint('xyz')).toBeNull();
  });
});

describe('the address and country', () => {
  const headers = (values: Record<string, string>) => new Headers(values);

  it('come from the host, checked', () => {
    expect(clientAddress(headers({ 'x-real-ip': '203.0.113.7' }))).toBe('203.0.113.7');
    expect(clientAddress(headers({ 'x-real-ip': '2001:db8::1' }))).toBe('2001:db8::1');
    expect(clientAddress(headers({ 'x-real-ip': '999.1.1.1' }))).toBeNull();
    expect(clientAddress(headers({ 'x-real-ip': 'evil; drop' }))).toBeNull();
    expect(clientAddress(headers({}))).toBeNull();
    expect(clientCountry(headers({ 'x-vercel-ip-country': 'jo' }))).toBe('JO');
    expect(clientCountry(headers({ 'x-vercel-ip-country': 'XX' }))).toBeNull();
    expect(clientCountry(headers({ 'x-vercel-ip-country': 'JOR' }))).toBeNull();
  });

  it('ignore what the visitor could send in other headers', () => {
    expect(clientAddress(headers({ 'x-forwarded-for': '198.51.100.1' }))).toBeNull();
  });
});

describe('once a day', () => {
  it('marks an account and a UTC day', () => {
    expect(seenMark('u1', new Date('2026-12-05T23:59:59Z'))).toBe('u1:2026-12-05');
    expect(seenMark('u1', new Date('2026-12-06T00:00:00Z'))).toBe('u1:2026-12-06');
  });
});

describe('the fingerprint', () => {
  it('is one fixed text for the same browser', () => {
    const parts = {
      screen: '1440x900',
      colorDepth: 24,
      pixelRatio: 2,
      timeZone: 'Asia/Amman',
      languages: ['ar-JO', 'en'],
      platform: 'macOS',
      cores: 8,
      memory: 8,
      touchPoints: 0,
    };
    expect(fingerprintSource(parts)).toBe(
      'screen=1440x900|depth=24|ratio=2|zone=Asia/Amman|languages=ar-JO,en|platform=macOS|cores=8|memory=8|touch=0',
    );
    expect(fingerprintSource({ ...parts, timeZone: 'UTC' })).not.toBe(fingerprintSource(parts));
  });
});

describe('hex', () => {
  it('writes bytes as lowercase hex', () => {
    expect(toHex(new Uint8Array([0, 15, 171, 255]))).toBe('000fabff');
    expect(toHex(new Uint8Array([1, 2]).buffer)).toBe('0102');
  });
});
