import { describe, expect, it } from 'vitest';

import { groupCasinoSettings, previewWheel } from './casino-settings';
import type { HouseSetting } from './house-settings';

const setting = (key: string): HouseSetting => ({
  key,
  valueType: 'decimal',
  unit: null,
  min: null,
  max: null,
  allowsUnlimited: false,
  value: null,
  version: null,
});

describe('previewWheel', () => {
  it('works out the return and the win chance without floats', () => {
    // 4.75 + 2.375 + 2.375 = 9.5 over 10 segments: 95%, 3 of 10 above 1x.
    const preview = previewWheel('4.75, 0, 0, 0, 2.375, 0, 0, 0, 2.375, 0');
    expect(preview).toMatchObject({ returnPercent: '95', winChance: '30' });
    expect(preview?.segments).toHaveLength(10);
    expect(previewWheel('0.1 0.2')?.returnPercent).toBe('15');
    expect(previewWheel('1, 1, 0.333333')?.returnPercent).toBe('77.777767');
  });

  it('refuses what is not 2 to 100 multipliers', () => {
    expect(previewWheel('')).toBeNull();
    expect(previewWheel('2')).toBeNull();
    expect(previewWheel('2, x')).toBeNull();
    expect(previewWheel('2, -1')).toBeNull();
    expect(previewWheel('2, 1.1234567')).toBeNull();
    expect(previewWheel('2, 01')).toBeNull();
    expect(previewWheel(Array(101).fill('1').join(','))).toBeNull();
    expect(previewWheel(Array(100).fill('1').join(','))).not.toBeNull();
  });
});

describe('groupCasinoSettings', () => {
  it('keeps the listed order and puts the rest last', () => {
    const groups = groupCasinoSettings([
      setting('casino.min_bet'),
      setting('casino.user_daily_bet_limit'),
      setting('casino.house_edge_percent'),
      setting('casino.demo_chips'),
    ]);
    expect(groups.map((g) => g.id)).toEqual(['game', 'demo', 'other']);
    expect(groups[0]?.settings.map((s) => s.key)).toEqual([
      'casino.house_edge_percent',
      'casino.min_bet',
    ]);
  });
});
