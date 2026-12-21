import { describe, expect, it } from 'vitest';

import type { Market } from '@/lib/house';

import { previewHouseTicket, type TicketFields } from './house-ticket-math';

const market: Market = {
  symbol: 'BTC/USDT',
  enabled: true,
  reason: null,
  max_leverage: 20,
  min_margin: '1',
  max_margin: '1000',
  spread_percent: '2',
  stop_out_percent: '20',
  max_deviation_percent: '0.5',
  pending_order_days: null,
  quote: {
    ask: '101',
    mid: '100',
    bid: '99',
    at: '2026-12-21T12:00:00Z',
    source: 'test',
    ttl: 1000,
  },
};

const fields: TicketFields = {
  side: 'buy',
  type: 'market',
  margin: '101',
  leverage: '2',
  level: '',
  stopLoss: '',
  takeProfit: '',
  deviation: '',
};

const preview = (overrides: Partial<TicketFields> = {}, terms: Partial<Market> = {}) =>
  previewHouseTicket({ ...market, ...terms }, '500', { ...fields, ...overrides });

describe('house ticket preview', () => {
  it('shows market buy estimates using the quote, and retains the shown side and configured deviation', () => {
    expect(preview()).toEqual({
      action: {
        action: 'open',
        symbol: 'BTC/USDT',
        side: 'buy',
        margin: '101',
        leverage: 2,
        shownPrice: '101.0000000000',
        stopLoss: null,
        takeProfit: null,
        maxDeviation: null,
      },
      entry: '101.0000000000',
      size: '2.000000000000',
      maxLoss: '101.000000',
      stopOut: '60.6000000000',
      spreadCost: '4.000000',
      deviation: '0.5',
    });
  });

  it('uses the bid (rather than the mid or ask) for market sells', () => {
    expect(preview({ side: 'sell', margin: '99', deviation: '0.25' })).toMatchObject({
      action: { shownPrice: '99.0000000000', maxDeviation: '0.25' },
      size: '2.000000000000',
      stopOut: '138.6000000000',
      spreadCost: '4.000000',
      deviation: '0.25',
    });
  });

  it('estimates spread at a pending order level and does not submit a quote or deviation for execution', () => {
    expect(preview({ type: 'limit', level: '90', margin: '90', deviation: '5' })).toEqual({
      action: {
        action: 'order',
        symbol: 'BTC/USDT',
        side: 'buy',
        margin: '90',
        leverage: 2,
        orderType: 'limit',
        level: '90.0000000000',
        stopLoss: null,
        takeProfit: null,
      },
      entry: '90.0000000000',
      size: '2.000000000000',
      maxLoss: '90.000000',
      stopOut: '54.0000000000',
      spreadCost: '3.564357',
      deviation: null,
    });
  });

  it.each([
    ['buy', 'limit', '100', '101'],
    ['buy', 'stop', '102', '101'],
    ['sell', 'limit', '100', '99'],
    ['sell', 'stop', '98', '99'],
  ] as const)(
    'validates %s %s direction against the correct quoted side',
    (side, type, valid, invalid) => {
      expect(preview({ side, type, level: valid })).toHaveProperty('action');
      expect(preview({ side, type, level: invalid })).toEqual({
        issue: 'badLevel',
        field: 'level',
      });
    },
  );

  it('checks protective levels against the market mid or requested order price, as SQL does', () => {
    expect(preview({ stopLoss: '100.5' })).toEqual({ issue: 'badStopLoss', field: 'stopLoss' });
    expect(preview({ takeProfit: '100.5' })).toHaveProperty('action');
    expect(preview({ type: 'limit', level: '90', stopLoss: '90' })).toEqual({
      issue: 'badStopLoss',
      field: 'stopLoss',
    });
    expect(preview({ side: 'sell', stopLoss: '90' })).toEqual({
      issue: 'badStopLoss',
      field: 'stopLoss',
    });
    expect(preview({ side: 'sell', takeProfit: '100' })).toEqual({
      issue: 'badTakeProfit',
      field: 'takeProfit',
    });
  });

  it('truncates size to 12 places and floors the long stop-out price as the DB does', () => {
    const prices = { ...market.quote!, ask: '3', bid: '3', mid: '3' };
    expect(
      preview(
        { margin: '1', leverage: '1' },
        { quote: prices, spread_percent: '0', stop_out_percent: '0' },
      ),
    ).toMatchObject({
      size: '0.333333333333',
      stopOut: '0.0000000001',
      spreadCost: '0.000000',
    });
  });

  it('refuses unavailable data and fails closed when configured limits are missing', () => {
    expect(preview({}, { quote: null })).toEqual({ issue: 'unavailable' });
    expect(preview({}, { reason: 'paused' })).toEqual({ issue: 'unavailable' });
    expect(preview({}, { spread_percent: null })).toEqual({ issue: 'unavailable' });
    // The server must decide whether a specific opening lowers the house's exposure.
    expect(preview({}, { reason: 'reduce_only' })).toHaveProperty('action');
  });

  it('validates precise decimal user input and leaves unlimited deviation blank', () => {
    expect(preview({ margin: '1e2' })).toMatchObject({ issue: 'badMargin' });
    expect(preview({ margin: '0.0000001' })).toMatchObject({ issue: 'badMargin' });
    expect(preview({ margin: '501' })).toMatchObject({ issue: 'notEnough' });
    expect(preview({ leverage: '21' })).toMatchObject({ issue: 'badLeverage' });
    expect(preview({ deviation: '0' })).toMatchObject({ issue: 'badDeviation' });
    expect(preview({ deviation: '101' })).toMatchObject({ issue: 'badDeviation' });
    expect(preview({}, { max_deviation_percent: null })).toMatchObject({
      action: { maxDeviation: null },
      deviation: null,
    });
  });
});
