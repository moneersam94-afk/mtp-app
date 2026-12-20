import { describe, expect, it } from 'vitest';

import { takeRequestNetwork } from './request-network';

const testProof = 'ab'.repeat(32);
const direct = { 'x-real-ip': '203.0.113.7', 'x-vercel-ip-country': 'jo' };
const edge = {
  'x-k4t-edge-proof': testProof,
  'x-k4t-edge-address': '2001:db8::1',
  'x-k4t-edge-country': 'GB',
};

describe('request network metadata', () => {
  it.each(['198.51.100.7', '2001:db8::1', '::ffff:192.0.2.1'])(
    'accepts a verified Cloudflare address %s and consumes all private headers',
    (ip) => {
      const headers = new Headers({ ...direct, ...edge, 'x-k4t-edge-address': ip });
      expect(takeRequestNetwork(headers, testProof, true)).toEqual({ ip, country: 'GB' });
      for (const name of Object.keys(edge)) expect(headers.has(name)).toBe(false);
      expect(headers.get('x-real-ip')).toBe(direct['x-real-ip']);
    },
  );

  it.each(['', 'ab', 'cd'.repeat(32), `${testProof}, ${testProof}`])(
    'ignores an absent, invalid, mismatched or repeated proof',
    (proof) => {
      const headers = new Headers({ ...direct, ...edge, 'x-k4t-edge-proof': proof });
      expect(takeRequestNetwork(headers, testProof, true)).toEqual({
        ip: '203.0.113.7',
        country: 'JO',
      });
      expect(headers.has('x-k4t-edge-proof')).toBe(false);
    },
  );

  it('uses only Vercel metadata for a direct request and after DNS rollback', () => {
    const headers = new Headers({
      ...direct,
      'cf-connecting-ip': '192.0.2.9',
      'cf-ipcountry': 'AU',
      'x-forwarded-for': '192.0.2.99',
    });
    expect(takeRequestNetwork(headers, testProof, true)).toEqual({
      ip: '203.0.113.7',
      country: 'JO',
    });
    expect(takeRequestNetwork(new Headers({ ...direct, ...edge }), undefined, true)).toEqual({
      ip: '203.0.113.7',
      country: 'JO',
    });
  });

  it('does not accept spoofable headers locally even with a matching proof', () => {
    expect(takeRequestNetwork(new Headers({ ...direct, ...edge }), testProof, false)).toEqual({
      ip: null,
      country: null,
    });
  });

  it.each([
    '999.1.1.1',
    ':::',
    '2001:db8::1::2',
    'fe80::1%eth0',
    '1.2.3.4/24',
    '1.2.3.4, 2.3.4.5',
    'evil; drop',
  ])('rejects invalid addresses without recording the proxy address (%s)', (ip) => {
    const headers = new Headers({ ...direct, ...edge, 'x-k4t-edge-address': ip });
    expect(takeRequestNetwork(headers, testProof, true)).toEqual({ ip: null, country: 'GB' });
  });

  it.each(['XX', 'ZZ', 'T1', 'JOR', ''])(
    'discards an invalid or unknown country (%s)',
    (country) => {
      const headers = new Headers({ ...direct, ...edge, 'x-k4t-edge-country': country });
      expect(takeRequestNetwork(headers, testProof, true)).toEqual({
        ip: '2001:db8::1',
        country: null,
      });
    },
  );

  it('does not substitute Vercel metadata for missing authenticated fields', () => {
    expect(
      takeRequestNetwork(
        new Headers({ ...direct, 'x-k4t-edge-proof': testProof }),
        testProof,
        true,
      ),
    ).toEqual({ ip: null, country: null });
  });
});
