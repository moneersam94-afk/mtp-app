import { describe, expect, it } from 'vitest';

import {
  compare,
  decimalText,
  settingText,
  settingValue,
  type HouseSetting,
} from './house-settings';

const setting = (over: Partial<HouseSetting>): HouseSetting => ({
  key: 'house.test',
  valueType: 'decimal',
  unit: 'percent',
  min: '0.01',
  max: '100',
  allowsUnlimited: false,
  value: null,
  version: null,
  ...over,
});

describe('settingValue', () => {
  it('keeps decimals as text, inside the range', () => {
    expect(settingValue(setting({}), ' 12.5 ')).toBe('12.5');
    expect(settingValue(setting({}), '100')).toBe('100');
    expect(settingValue(setting({}), '100.000001')).toBeNull();
    expect(settingValue(setting({}), '0.001')).toBeNull();
    expect(settingValue(setting({}), '1.1234567')).toBeNull();
    expect(settingValue(setting({}), '-1')).toBeNull();
    expect(settingValue(setting({}), '1e3')).toBeNull();
  });

  it('takes "unlimited" only where it is allowed', () => {
    const counted = setting({ valueType: 'integer', unit: 'count', min: '1', max: null });
    expect(settingValue(counted, 'unlimited')).toBeNull();
    expect(settingValue({ ...counted, allowsUnlimited: true }, 'Unlimited')).toBe('unlimited');
    expect(settingValue(counted, '7')).toBe('7');
    expect(settingValue(counted, '0')).toBeNull();
    expect(settingValue(counted, '7.5')).toBeNull();
  });

  it('reads durations, booleans and country lists', () => {
    const duration = setting({ valueType: 'duration', unit: null, min: null, max: null });
    expect(settingValue(duration, 'p7d')).toBe('P7D');
    expect(settingValue(duration, 'PT15M')).toBe('PT15M');
    expect(settingValue(duration, 'P')).toBeNull();
    expect(settingValue(duration, '7 days')).toBeNull();
    const flag = setting({ valueType: 'boolean', unit: null, min: null, max: null });
    expect(settingValue(flag, 'true')).toBe(true);
    expect(settingValue(flag, 'yes')).toBeNull();
    const countries = setting({ valueType: 'country_list', unit: null, min: null, max: null });
    expect(settingValue(countries, 'sa, ae  kw')).toEqual(['SA', 'AE', 'KW']);
    expect(settingValue(countries, '')).toEqual([]);
    expect(settingValue(countries, 'SA, SA')).toBeNull();
    expect(settingValue(countries, 'SAU')).toBeNull();
    const periods = setting({ valueType: 'duration_list', unit: null, min: null, max: null });
    expect(settingValue(periods, 'p1d, P7D  Permanent')).toEqual(['P1D', 'P7D', 'permanent']);
    expect(settingValue(periods, '')).toBeNull();
    expect(settingValue(periods, 'P1D, p1d')).toBeNull();
    expect(settingValue(periods, 'P1D, 7 days')).toBeNull();
    expect(settingValue(periods, 'P')).toBeNull();
  });
});

describe('settingText', () => {
  it('shows stored values the way they are typed back', () => {
    expect(settingText(setting({ value: '12.5' }))).toBe('12.5');
    expect(settingText(setting({ value: null }))).toBe('');
    expect(settingText(setting({ valueType: 'country_list', value: ['SA', 'AE'] }))).toBe('SA, AE');
    expect(settingText(setting({ valueType: 'duration_list', value: ['P1D', 'permanent'] }))).toBe(
      'P1D, permanent',
    );
    expect(settingText(setting({ valueType: 'boolean', value: false }))).toBe('false');
  });
});

describe('compare and decimalText', () => {
  it('compares decimals without floats', () => {
    expect(compare('100', '99.999999')).toBe(1);
    expect(compare('0.01', '0.010')).toBe(0);
    expect(compare('0.009', '0.01')).toBe(-1);
    expect(compare('12345678901234.000001', '12345678901234')).toBe(1);
  });

  it('drops trailing zeros only after a point', () => {
    expect(decimalText('12.500000')).toBe('12.5');
    expect(decimalText('100.000000')).toBe('100');
    expect(decimalText('1000')).toBe('1000');
    expect(decimalText(null)).toBe('—');
  });
});
