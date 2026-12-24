import { describe, expect, it } from 'vitest';

import {
  allowedTarget,
  previewRise,
  riseDurationMs,
  wheelPayouts,
  wheelRotation,
  type RiseTerms,
} from './rise-wheel';

const TERMS: RiseTerms = {
  open: true,
  house_edge: '5',
  min_target: '1.01',
  max_target: '50',
  default_target: '2.375',
  min_bet: '0.1',
};

describe('Crown Rise display helpers', () => {
  it('allows a target inside the terms with up to 6 decimals', () => {
    expect(allowedTarget('2.375', TERMS)).toBe('2.375');
    expect(allowedTarget('1.01', TERMS)).toBe('1.01');
    expect(allowedTarget('50', TERMS)).toBe('50');
    expect(allowedTarget('1.005', TERMS)).toBeNull();
    expect(allowedTarget('50.000001', TERMS)).toBeNull();
    expect(allowedTarget('1.1234567', TERMS)).toBeNull();
    expect(allowedTarget('', TERMS)).toBeNull();
    expect(allowedTarget('abc', TERMS)).toBeNull();
    expect(allowedTarget('-2', TERMS)).toBeNull();
  });

  it('previews the chance and the payout exactly', () => {
    expect(previewRise(TERMS, '2.375', '10')).toEqual({ chance: '40.000000', payout: '23.750000' });
    expect(previewRise(TERMS, '3', null)).toEqual({ chance: '31.666667', payout: null });
  });
});

describe('Royal Wheel display helpers', () => {
  it('pays bet x segment for every segment', () => {
    expect(wheelPayouts(['2.375', '0', '2.375', '0', '0'], '10')).toEqual([
      '23.750000',
      '0.000000',
      '23.750000',
      '0.000000',
      '0.000000',
    ]);
    expect(wheelPayouts(['0.5'], '0.000003')).toEqual(['0.000002']);
  });
});

describe('reveal helpers', () => {
  it('lands the centre of every segment under the pointer', () => {
    for (const count of [3, 5, 8, 12, 20]) {
      const angle = 360 / count;
      for (let segment = 0; segment < count; segment++) {
        for (const current of [0, 1234.5, 2880]) {
          const rotation = wheelRotation(current, segment, count);
          expect(rotation).toBeGreaterThan(current + 3 * 360);
          // The wheel turned by `rotation`, so what is under the pointer was at -rotation.
          const under = (((360 - (rotation % 360)) % 360) + 360) % 360;
          expect(under).toBeCloseTo(segment * angle + angle / 2, 6);
        }
      }
    }
  });

  it('takes the same time per multiplier whatever the target', () => {
    expect(riseDurationMs('1.00')).toBe(0);
    expect(riseDurationMs('2.00')).toBeCloseTo(900, 6);
    expect(riseDurationMs('4.00')).toBeCloseTo(1800, 6);
  });
});
