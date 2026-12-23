import { describe, expect, it } from 'vitest';

import { durationParts, endsAt, minutesParts, minutesSince } from './safety';

describe('durationParts', () => {
  it('reads the durations the owner can set', () => {
    expect(durationParts('P1D')).toEqual([{ unit: 'days', count: 1 }]);
    expect(durationParts('PT30M')).toEqual([{ unit: 'minutes', count: 30 }]);
    expect(durationParts('P180D')).toEqual([{ unit: 'days', count: 180 }]);
    expect(durationParts('P1Y')).toEqual([{ unit: 'years', count: 1 }]);
    expect(durationParts('P1M')).toEqual([{ unit: 'months', count: 1 }]);
    expect(durationParts('P2W')).toEqual([{ unit: 'weeks', count: 2 }]);
    expect(durationParts('P1DT2H')).toEqual([
      { unit: 'days', count: 1 },
      { unit: 'hours', count: 2 },
    ]);
  });
  it('is null for permanent and for text that is not a duration', () => {
    expect(durationParts('permanent')).toBeNull();
    expect(durationParts('P')).toBeNull();
    expect(durationParts('PT')).toBeNull();
    expect(durationParts('P1.5D')).toBeNull();
  });
});

describe('minutesParts', () => {
  it('splits into hours and minutes', () => {
    expect(minutesParts(150)).toEqual([
      { unit: 'hours', count: 2 },
      { unit: 'minutes', count: 30 },
    ]);
    expect(minutesParts(60)).toEqual([{ unit: 'hours', count: 1 }]);
    expect(minutesParts(0)).toEqual([{ unit: 'minutes', count: 0 }]);
    expect(minutesParts(-5)).toEqual([{ unit: 'minutes', count: 0 }]);
  });
});

describe('minutesSince', () => {
  it('counts whole minutes and never goes negative', () => {
    const now = new Date('2027-01-01T12:00:00Z');
    expect(minutesSince('2027-01-01T11:15:30Z', now)).toBe(44);
    expect(minutesSince('2027-01-01T13:00:00Z', now)).toBe(0);
  });
});

describe('endsAt', () => {
  const from = new Date('2027-01-31T10:00:00Z');
  it('adds days and weeks', () => {
    expect(endsAt(from, 'P1D')?.toISOString()).toBe('2027-02-01T10:00:00.000Z');
    expect(endsAt(from, 'P2W')?.toISOString()).toBe('2027-02-14T10:00:00.000Z');
  });
  it('adds a year and minutes', () => {
    expect(endsAt(from, 'P1Y')?.toISOString()).toBe('2028-01-31T10:00:00.000Z');
    expect(endsAt(from, 'PT30M')?.toISOString()).toBe('2027-01-31T10:30:00.000Z');
  });
  it('is null for permanent', () => {
    expect(endsAt(from, 'permanent')).toBeNull();
  });
});
