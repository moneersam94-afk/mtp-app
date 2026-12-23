import { describe, expect, it } from 'vitest';

import { houseErrorOf, houseRpcFor, matchesPosition, parseHouseCommand } from './house-trading.ts';

const requestId = '00000000-0000-4000-8000-000000000001';
const open = {
  action: 'open',
  symbol: 'BTC/USDT',
  side: 'buy',
  margin: '100',
  leverage: 10,
  requestId,
};

describe('parseHouseCommand', () => {
  it('reads an open order, its optional fields empty', () => {
    expect(parseHouseCommand(open)).toEqual({
      ...open,
      stopLoss: null,
      takeProfit: null,
      shownPrice: null,
      maxDeviation: null,
    });
  });

  it('keeps the levels, the shown price and the deviation as text', () => {
    expect(
      parseHouseCommand({
        ...open,
        stopLoss: '90000',
        takeProfit: '110000.5',
        shownPrice: '100049.25',
        maxDeviation: '0.1',
      }),
    ).toMatchObject({
      stopLoss: '90000',
      takeProfit: '110000.5',
      shownPrice: '100049.25',
      maxDeviation: '0.1',
    });
  });

  it('reads a close', () => {
    expect(
      parseHouseCommand({
        action: 'close',
        symbol: 'ETH/USDT',
        position: 7,
        percent: '50',
        requestId,
      }),
    ).toEqual({ action: 'close', symbol: 'ETH/USDT', position: 7, percent: '50', requestId });
  });

  it('never takes a price as the execution price', () => {
    const command = parseHouseCommand({ ...open, price: '1' });
    expect(command).not.toHaveProperty('price');
  });

  it.each([
    ['an unknown instrument', { ...open, symbol: 'XAU/USD' }],
    ['a bad side', { ...open, side: 'long' }],
    ['a number margin', { ...open, margin: 100 }],
    ['a margin in exponent form', { ...open, margin: '1e3' }],
    ['a fractional leverage', { ...open, leverage: 2.5 }],
    ['a bad request id', { ...open, requestId: 'x' }],
    ['a negative shown price', { ...open, shownPrice: '-1' }],
    ['a number deviation', { ...open, maxDeviation: 0.1 }],
    ['an unknown action', { ...open, action: 'place' }],
    [
      'a close without a position',
      { action: 'close', symbol: 'BTC/USDT', percent: '50', requestId },
    ],
    [
      'a close with a number percent',
      { action: 'close', symbol: 'BTC/USDT', position: 1, percent: 50, requestId },
    ],
    ['nothing', null],
  ])('refuses %s', (_case, body) => {
    expect(() => parseHouseCommand(body)).toThrow('bad_input');
  });
});

describe('houseRpcFor', () => {
  const prices = { binance: { price: '100000', at: 1 }, okx: { price: '100001', at: 2 } };

  it('opens with the prices read on the server', () => {
    expect(houseRpcFor(parseHouseCommand(open), 'user-1', prices)).toEqual({
      name: 'house_open_position',
      args: {
        p_user: 'user-1',
        p_symbol: 'BTC/USDT',
        p_side: 'buy',
        p_margin: '100',
        p_leverage: 10,
        p_stop_loss: null,
        p_take_profit: null,
        p_shown_price: null,
        p_max_deviation: null,
        p_prices: prices,
        p_request_id: requestId,
      },
    });
  });

  it('closes with the prices read on the server', () => {
    const command = parseHouseCommand({
      action: 'close',
      symbol: 'BTC/USDT',
      position: 3,
      percent: '100',
      requestId,
    });
    expect(houseRpcFor(command, 'user-1', prices)).toEqual({
      name: 'house_close_position',
      args: {
        p_user: 'user-1',
        p_position: 3,
        p_percent: '100',
        p_prices: prices,
        p_request_id: requestId,
      },
    });
  });
});

describe('a pending order', () => {
  const prices = { binance: { price: '100000', at: 1 }, okx: { price: '100001', at: 2 } };
  const order = { ...open, action: 'order', orderType: 'limit', level: '99000' };

  it('is placed with the prices read on the server, which decide the kinds of level allowed', () => {
    expect(
      houseRpcFor(parseHouseCommand({ ...order, stopLoss: '98000' }), 'user-1', prices),
    ).toEqual({
      name: 'house_place_order',
      args: {
        p_user: 'user-1',
        p_symbol: 'BTC/USDT',
        p_side: 'buy',
        p_order_type: 'limit',
        p_level: '99000',
        p_margin: '100',
        p_leverage: 10,
        p_stop_loss: '98000',
        p_take_profit: null,
        p_prices: prices,
        p_request_id: requestId,
      },
    });
  });

  it('needs a limit or a stop, and a level written as a decimal', () => {
    expect(() => parseHouseCommand({ ...order, orderType: 'market' })).toThrow('bad_input');
    expect(() => parseHouseCommand({ ...order, level: 99000 })).toThrow('bad_input');
    expect(() => parseHouseCommand({ ...order, level: '-1' })).toThrow('bad_input');
    expect(() => parseHouseCommand({ ...order, margin: undefined })).toThrow('bad_input');
  });

  it('explains a level that would fill now', () => {
    expect(houseErrorOf({ code: '22023', hint: 'bad_level' })).toBe('bad_level');
  });
});

describe('houseErrorOf', () => {
  it.each([
    [{ code: 'PT409', hint: 'reduce_only', details: 'solvency' }, 'solvency'],
    [{ code: 'PT409', hint: 'reduce_only', details: 'total_exposure_cap' }, 'exposure_cap'],
    [{ code: 'PT409', hint: 'reduce_only', details: 'exposure_cap' }, 'exposure_cap'],
    [{ code: 'PT409', hint: 'price_unavailable' }, 'price_unavailable'],
    [{ code: 'PT503', hint: 'paused' }, 'paused'],
    [{ code: 'PT503', hint: 'maintenance' }, 'maintenance'],
    [{ code: 'PT409', hint: 'not_eligible' }, 'not_eligible'],
    [{ code: 'PT503' }, 'feature_closed'],
    [{ code: '22023' }, 'bad_input'],
    [{ code: 'PT409', hint: 'something_else' }, 'failed'],
    [null, 'failed'],
  ])('reads %j as %s', (body, expected) => {
    expect(houseErrorOf(body)).toBe(expected);
  });
});

it('rejects a substituted close symbol and an unknown or foreign position', () => {
  expect(matchesPosition('ETH/USDT', 'BTC/USDT')).toBe(false);
  expect(matchesPosition('ETH/USDT', null)).toBe(false);
  expect(matchesPosition('ETH/USDT', 'ETH/USDT')).toBe(true);
});
