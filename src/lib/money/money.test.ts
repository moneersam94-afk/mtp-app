import { Decimal } from 'decimal.js';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { addUsdt, assertUsdt, InvalidAmountError, parseUsdt, serializeUsdt, subtractUsdt } from '.';

const MAX = '99999999999999.999999';
const SCALE = 1_000_000n;

/** Independent oracle: integer micro-USDT with BigInt, sharing no code with decimal.js. */
function toMicro(text: string): bigint {
  const negative = text.startsWith('-');
  const [whole = '0', fraction = ''] = (negative ? text.slice(1) : text).split('.');
  const micro = BigInt(whole) * SCALE + BigInt(fraction.padEnd(6, '0'));
  return negative ? -micro : micro;
}

function fromMicro(micro: bigint): string {
  const abs = micro < 0n ? -micro : micro;
  const text = `${abs / SCALE}.${(abs % SCALE).toString().padStart(6, '0')}`;
  return micro < 0n ? `-${text}` : text;
}

const maxMicro = toMicro(MAX);
const anyAmount = fc.bigInt({ min: -maxMicro, max: maxMicro });
const halfAmount = fc.bigInt({ min: -maxMicro / 2n, max: maxMicro / 2n });

describe('parseUsdt', () => {
  it.each([
    ['0', '0.000000'],
    ['10', '10.000000'],
    ['0.000001', '0.000001'],
    ['-30.5', '-30.500000'],
    ['1042.50', '1042.500000'],
    [MAX, MAX],
    [`-${MAX}`, `-${MAX}`],
  ])('accepts %s', (input, expected) => {
    expect(serializeUsdt(parseUsdt(input))).toBe(expected);
  });

  it.each([
    '',
    ' ',
    ' 1',
    '1 ',
    '1\n',
    '+1',
    '.5',
    '5.',
    '00',
    '01',
    '--1',
    '1e3',
    '1E-6',
    '0x10',
    '0b1',
    '1,000',
    '1_000',
    'NaN',
    'Infinity',
    '-Infinity',
    '١٠',
    '１０',
    '0.0000001',
    '100000000000000',
  ])('rejects %j', (input) => {
    expect(() => parseUsdt(input)).toThrow(InvalidAmountError);
  });

  it.each([[0.1], [10], [10n], [null], [undefined], [{}], [['1']], [new Decimal('1')]])(
    'rejects the non-string value %s at runtime',
    (input) => {
      expect(() => parseUsdt(input as unknown as string)).toThrow(InvalidAmountError);
    },
  );

  it('normalizes negative zero', () => {
    expect(serializeUsdt(parseUsdt('-0'))).toBe('0.000000');
    expect(serializeUsdt(parseUsdt('-0.000000'))).toBe('0.000000');
    // toFixed() hides the sign, but a balance check would still see it as negative.
    expect(parseUsdt('-0').isNegative()).toBe(false);
    expect(assertUsdt(new Decimal('-0')).isNegative()).toBe(false);
  });

  it('round-trips every representable amount', () => {
    fc.assert(
      fc.property(anyAmount, (micro) => {
        expect(serializeUsdt(parseUsdt(fromMicro(micro)))).toBe(fromMicro(micro));
      }),
      { numRuns: 2_000 },
    );
  });
});

describe('arithmetic', () => {
  it('is exact where JS floats are not', () => {
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(serializeUsdt(addUsdt(parseUsdt('0.1'), parseUsdt('0.2')))).toBe('0.300000');
  });

  it('keeps the last decimal at the largest amount', () => {
    const sum = addUsdt(parseUsdt('99999999999999.999998'), parseUsdt('0.000001'));
    expect(serializeUsdt(sum)).toBe(MAX);
  });

  it('agrees with integer arithmetic for addition and subtraction', () => {
    fc.assert(
      fc.property(halfAmount, halfAmount, (a, b) => {
        const left = parseUsdt(fromMicro(a));
        const right = parseUsdt(fromMicro(b));
        expect(serializeUsdt(addUsdt(left, right))).toBe(fromMicro(a + b));
        expect(serializeUsdt(subtractUsdt(left, right))).toBe(fromMicro(a - b));
      }),
      { numRuns: 2_000 },
    );
  });

  it('never drifts when the same amount is added repeatedly', () => {
    let total = parseUsdt('0');
    for (let i = 0; i < 10_000; i += 1) total = addUsdt(total, parseUsdt('0.000001'));
    expect(serializeUsdt(total)).toBe('0.010000');
  });

  it('returns zero, not negative zero, when equal amounts cancel', () => {
    const amount = parseUsdt('-7.25');
    expect(serializeUsdt(subtractUsdt(amount, amount))).toBe('0.000000');
    expect(subtractUsdt(amount, amount).isNegative()).toBe(false);
  });

  it('rejects overflow in both directions', () => {
    const step = parseUsdt('0.000001');
    expect(() => addUsdt(parseUsdt(MAX), step)).toThrow(InvalidAmountError);
    expect(() => subtractUsdt(parseUsdt(`-${MAX}`), step)).toThrow(InvalidAmountError);
  });
});

describe('assertUsdt', () => {
  it.each(['0.0000001', '1.1234567', '1e14', '-1e14', 'NaN', 'Infinity'])(
    'rejects %s instead of rounding it',
    (input) => {
      expect(() => assertUsdt(new Decimal(input))).toThrow(InvalidAmountError);
    },
  );

  it('rejects a division result that has no exact value', () => {
    expect(() => assertUsdt(new Decimal(10).div(3))).toThrow(InvalidAmountError);
  });
});

describe('isolation', () => {
  it('is unaffected by changes to the global Decimal configuration', () => {
    const { precision } = Decimal;
    try {
      Decimal.set({ precision: 3 });
      const sum = addUsdt(parseUsdt('99999999999998.999999'), parseUsdt('1'));
      expect(serializeUsdt(sum)).toBe(MAX);
    } finally {
      Decimal.set({ precision });
    }
  });
});
