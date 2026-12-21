import { describe, expect, it } from 'vitest';
import { canOpen, verifiedQuote, type HouseDesk, type Market } from './house';

const quote = {
  source: 'okx',
  spread: '0.1000',
  mid: '100',
  ask: '100.05',
  bid: '99.95',
  at: '2026-12-21T20:00:00Z',
  ttl: 3000,
};
const market: Market = {
  symbol: 'BTC/USDT',
  enabled: true,
  reason: null,
  quote,
  max_leverage: 10,
  min_margin: '10',
  max_margin: '1000',
  spread_percent: quote.spread,
  stop_out_percent: '20',
  max_deviation_percent: null,
  pending_order_days: null,
};
const desk: HouseDesk = {
  account: 'user',
  available: '100',
  held: '0',
  markets: [market],
  positions: [],
  orders: [],
  eligibility: [],
  quiz: 1,
  countries_set: true,
  min_age: '18',
  disclosure: {
    version: 2,
    body_ar: 'اختبار',
    body_en: 'Test',
    published_at: quote.at,
    accepted_at: quote.at,
  },
};
describe('house desk', () => {
  it('subtracts network time and rejects expired, partial and inconsistent snapshots', () => {
    expect(verifiedQuote(quote, quote.spread, 800)?.ttl).toBe(2200);
    for (const bad of [
      null,
      { ...quote, mid: 100 },
      { ...quote, ask: '0' },
      { ...quote, source: 'binance' },
      { ...quote, ttl: 800 },
      { ...quote, spread: '1' },
    ])
      expect(verifiedQuote(bad, quote.spread, 800)).toBeNull();
  });
  it('shows reduce-only for the engine to decide, without skipping eligibility', () => {
    expect(canOpen({ ...market, reason: 'reduce_only' }, desk)).toBe(true);
    for (const reason of ['feature_closed', 'maintenance', 'instrument_closed', 'paused'] as const)
      expect(canOpen({ ...market, reason }, desk)).toBe(false);
    for (const requirement of [
      'country',
      'age',
      'quiz',
      'kyc',
      'acknowledgement',
      'suspended',
    ] as const)
      expect(canOpen(market, { ...desk, eligibility: [requirement] })).toBe(false);
    expect(canOpen(market, { ...desk, disclosure: null })).toBe(false);
    expect(
      canOpen(market, { ...desk, disclosure: { ...desk.disclosure!, accepted_at: null } }),
    ).toBe(false);
  });
});
