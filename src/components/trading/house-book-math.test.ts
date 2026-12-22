import { describe, expect, it } from 'vitest';

import type { HousePosition, Quote } from '@/lib/house';

import { positionEstimate, validLevel, validPercentage } from './house-book-math';

const position: HousePosition = {
  id: 42,
  symbol: 'BTC/USDT',
  side: 'buy',
  leverage: 2,
  margin: '10.000000',
  initial_margin: '20.000000',
  size: '0.200000000000',
  entry_price: '100.0000000000',
  spread_percent: '2.0000',
  stop_loss: null,
  take_profit: null,
  stop_out_price: '75.0000000000',
  status: 'open',
  opened_at: '2027-01-01T00:00:00Z',
  closed_at: null,
  order_id: null,
  closes: [],
};

const quote: Quote = {
  mid: '100.0000000000',
  bid: '99.9000000000',
  ask: '100.1000000000',
  at: '2027-01-01T00:00:01Z',
  source: 'coinbase',
  ttl: 1000,
};

describe('personal trading position display', () => {
  it('uses the spread recorded on the position, even when the current quote has another spread', () => {
    expect(positionEstimate(position, quote)).toEqual({ price: '99', pnl: '-0.200000' });
    expect(positionEstimate({ ...position, side: 'sell' }, quote)).toEqual({
      price: '101',
      pnl: '-0.200000',
    });
  });

  it('caps estimated losses at the remaining isolated margin', () => {
    expect(positionEstimate(position, { ...quote, mid: '10' })?.pnl).toBe('-10.000000');
  });

  it('floors estimated gain or loss according to the real engine rounding rule', () => {
    const held = { ...position, size: '0.000000800000', spread_percent: '0' };
    expect(positionEstimate(held, { ...quote, mid: '101' })?.pnl).toBe('0.000000');
    expect(positionEstimate(held, { ...quote, mid: '99' })?.pnl).toBe('-0.000001');
  });

  it('never displays an estimate without an available agreed quote', () => {
    expect(positionEstimate(position, null)).toBeNull();
  });
});

describe('personal trading management input', () => {
  it('accepts a blank price for removing a level and requires a positive decimal otherwise', () => {
    expect(validLevel('')).toBe(true);
    expect(validLevel('0.0000000001')).toBe(true);
    expect(validLevel('0')).toBe(false);
    expect(validLevel('1e2')).toBe(false);
    expect(validLevel('0.00000000001')).toBe(false);
  });

  it('accepts only percentages strictly between zero and one hundred for partial closes', () => {
    expect(validPercentage('0.01')).toBe(true);
    expect(validPercentage('99.99')).toBe(true);
    expect(validPercentage('100')).toBe(false);
    expect(validPercentage('0')).toBe(false);
    expect(validPercentage('12.345')).toBe(false);
  });
});
