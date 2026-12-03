import { createHmac } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  canonicalBody,
  exactNumbers,
  isFinalStatus,
  isSignedByNowPayments,
  toUsdtAmount,
} from './nowpayments';

// Not a real secret: made up for this test.
const secret = 'test-ipn-secret-not-real';

// The documentation's example notification, in the order NOWPayments sends it.
const body = `{"payment_id":123456789,"parent_payment_id":987654321,"invoice_id":null,"payment_status":"finished","pay_address":"0xabc0000000000000000000000000000000000001","payin_extra_id":null,"price_amount":1,"price_currency":"usd","pay_amount":15,"actually_paid":15.25,"actually_paid_at_fiat":0,"pay_currency":"usdtbsc","order_id":null,"order_description":null,"purchase_id":"123456789","outcome_amount":14.8106,"outcome_currency":"usdtbsc","payment_extra_ids":null,"fee":{"currency":"usdtbsc","depositFee":0.07625,"withdrawalFee":0,"serviceFee":0}}`;

// Computed separately with Python's hmac and json.dumps(sort_keys=True), as the
// NOWPayments documentation shows, so this test does not check the code against itself.
const signature =
  'c3c523b4a4423a3ea35c5e5be47813d38d11810eb279a794361a4cf4719c1aef3f4234d0e36403004f115f1b2fa11c0bf531273656e0403eed7793f6768c8b3c';

describe('isSignedByNowPayments', () => {
  it('accepts the body NOWPayments signed', async () => {
    expect(await isSignedByNowPayments(body, signature, secret)).toBe(true);
    expect(await isSignedByNowPayments(body, signature.toUpperCase(), secret)).toBe(true);
  });

  it('refuses a body changed after signing, even by one digit', async () => {
    const changed = body.replace('"actually_paid":15.25', '"actually_paid":15.26');
    expect(await isSignedByNowPayments(changed, signature, secret)).toBe(false);
  });

  it('refuses another secret, a wrong signature, or none', async () => {
    expect(await isSignedByNowPayments(body, signature, 'another-secret')).toBe(false);
    expect(await isSignedByNowPayments(body, signature.replace(/^c/, 'd'), secret)).toBe(false);
    expect(await isSignedByNowPayments(body, '', secret)).toBe(false);
    expect(await isSignedByNowPayments(body, null, secret)).toBe(false);
    expect(await isSignedByNowPayments(body, 'not-hex', secret)).toBe(false);
  });

  it('refuses everything when no secret is configured', async () => {
    expect(await isSignedByNowPayments(body, signature, '')).toBe(false);
    expect(await isSignedByNowPayments(body, signature, undefined)).toBe(false);
  });

  it('refuses a body that is not a JSON object', async () => {
    for (const raw of ['', 'not json', '[1,2]', 'null', '"text"']) {
      const sig = createHmac('sha512', secret).update(raw).digest('hex');
      expect(await isSignedByNowPayments(raw, sig, secret), raw).toBe(false);
    }
  });

  it('signs keys in sorted order at every level, like the Node.js example', async () => {
    const reordered = JSON.stringify(
      Object.fromEntries(Object.entries(JSON.parse(body)).reverse()),
    );
    expect(await isSignedByNowPayments(reordered, signature, secret)).toBe(true);
  });
});

describe('canonicalBody', () => {
  it('sorts keys at every level', () => {
    expect(canonicalBody({ b: 1, a: { d: null, c: 'x' } })).toBe('{"a":{"c":"x","d":null},"b":1}');
  });

  it('turns arrays into objects, as the documented example does', () => {
    expect(canonicalBody({ list: ['x', 'y'] })).toBe('{"list":{"0":"x","1":"y"}}');
  });
});

describe('exactNumbers', () => {
  it('keeps every number exactly as it was written', () => {
    const numbers = exactNumbers('{"actually_paid":100.123456789123,"fee":{"depositFee":0.1}}');
    expect(numbers.get('actually_paid')).toBe('100.123456789123');
    expect(numbers.get('depositFee')).toBe('0.1');
  });
});

describe('toUsdtAmount', () => {
  it.each([
    ['15', '15'],
    ['15.25', '15.25'],
    ['100.1234567', '100.123456'],
    ['100.1234569', '100.123456'],
    ['10.000000', '10'],
    ['0.0000009', '0'],
    ['0.5', '0.5'],
  ])('%s becomes %s, cut and never rounded up', (input, expected) => {
    expect(toUsdtAmount(input)).toBe(expected);
  });

  it.each([null, undefined, '', '-5', '1e-7', '1.2.3', 'abc', ' 5', '05', '100000000000000'])(
    'refuses %s',
    (input) => {
      expect(toUsdtAmount(input)).toBeNull();
    },
  );
});

describe('isFinalStatus', () => {
  it('treats only "finished" as final', () => {
    expect(isFinalStatus('finished')).toBe(true);
    for (const status of [
      'waiting',
      'confirming',
      'confirmed',
      'sending',
      'partially_paid',
      'failed',
      'refunded',
      'expired',
      null,
    ]) {
      expect(isFinalStatus(status), String(status)).toBe(false);
    }
  });
});
