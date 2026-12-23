import { describe, expect, it } from 'vitest';

import {
  formatDuration,
  isDurationAmount,
  isFixed,
  isSettingNumber,
  parseDuration,
  shownNumber,
} from './level-settings';

describe('parseDuration', () => {
  it.each([
    ['P1M', { amount: '1', unit: 'months' }],
    ['P7D', { amount: '7', unit: 'days' }],
    ['P30D', { amount: '30', unit: 'days' }],
    ['P14D', { amount: '14', unit: 'days' }],
    ['P2W', { amount: '14', unit: 'days' }],
    ['P1Y', { amount: '12', unit: 'months' }],
  ])('%s', (iso, expected) => expect(parseDuration(iso)).toEqual(expected));

  it.each(['PT15M', 'P0D', 'P1M2D', '', 'P'])('cannot show %j as days or months', (iso) =>
    expect(parseDuration(iso)).toBeNull(),
  );
  it('null stays null', () => expect(parseDuration(null)).toBeNull());
});

describe('formatDuration', () => {
  it('writes ISO 8601', () => {
    expect(formatDuration({ amount: '30', unit: 'days' })).toBe('P30D');
    expect(formatDuration({ amount: '1', unit: 'months' })).toBe('P1M');
  });
  it('round-trips', () => {
    for (const iso of ['P1M', 'P7D', 'P30D', 'P14D']) {
      const parsed = parseDuration(iso);
      expect(parsed && formatDuration(parsed)).toBe(iso);
    }
  });
});

it('checks a duration amount', () => {
  expect(isDurationAmount('1')).toBe(true);
  expect(isDurationAmount('0')).toBe(false);
  expect(isDurationAmount('1.5')).toBe(false);
  expect(isDurationAmount('')).toBe(false);
});

describe('isSettingNumber', () => {
  const percent = {
    value_type: 'decimal',
    min_value: '0',
    max_value: '100',
    allows_unlimited: false,
  };
  const count = { value_type: 'integer', min_value: '0', max_value: null, allows_unlimited: true };
  it('keeps to the range', () => {
    expect(isSettingNumber(percent, '15.5')).toBe(true);
    expect(isSettingNumber(percent, '100')).toBe(true);
    expect(isSettingNumber(percent, '100.5')).toBe(false);
    expect(isSettingNumber(percent, '-1')).toBe(false);
    expect(isSettingNumber(percent, '')).toBe(false);
    expect(isSettingNumber(percent, '1.1234567')).toBe(false);
  });
  it('allows unlimited only where the setting does', () => {
    expect(isSettingNumber(count, 'unlimited')).toBe(true);
    expect(isSettingNumber(percent, 'unlimited')).toBe(false);
    expect(isSettingNumber(count, '2.5')).toBe(false);
  });
});

it('shows numbers without trailing zeros', () => {
  expect(shownNumber('12.500000')).toBe('12.5');
  expect(shownNumber('100')).toBe('100');
  expect(shownNumber('10.000000')).toBe('10');
  expect(shownNumber(null)).toBe('');
});

it('knows a fixed setting', () => {
  expect(isFixed({ min_value: '0', max_value: '0' })).toBe(true);
  expect(isFixed({ min_value: '0', max_value: null })).toBe(false);
});
