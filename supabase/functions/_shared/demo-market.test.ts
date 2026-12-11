import { describe, expect, it } from 'vitest';

import {
  closedCandles,
  demoErrorOf,
  fetchPrice,
  parseCommand,
  priceText,
  rpcFor,
  runDemoMarket,
  type Fetch,
  type MarketStore,
} from './demo-market.ts';

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

describe('priceText', () => {
  it.each([
    ['97123.45000000', '97123.45'],
    ['0.00012345678912', '0.0001234567'],
    ['100', '100'],
    ['007.5', '7.5'],
  ])('%s becomes %s, cut to 10 decimals', (input, expected) => {
    expect(priceText(input)).toBe(expected);
  });

  it.each(['0', '0.00000000001', '-1', '1e5', '', 12, null])('refuses %s', (input) => {
    expect(() => priceText(input)).toThrow();
  });
});

describe('closedCandles', () => {
  const row = (t: number, closeTime: number) => [t, '1.0', '2.0', '0.5', '1.5', '10', closeTime];

  it('keeps only candles closed before now, oldest first', () => {
    const now = 1_000_000;
    expect(
      closedCandles([row(940_000, 999_999), row(880_000, 939_999), row(1_000_000, 1_059_999)], now),
    ).toEqual([
      { t: 880_000, o: '1', h: '2', l: '0.5', c: '1.5' },
      { t: 940_000, o: '1', h: '2', l: '0.5', c: '1.5' },
    ]);
  });

  it('refuses anything that is not a list', () => {
    expect(() => closedCandles({ code: -1121 }, 0)).toThrow();
  });
});

describe('fetchPrice', () => {
  it('reads the ticker of the pair', async () => {
    const urls: string[] = [];
    const fetch: Fetch = (url) => {
      urls.push(url);
      return json({ symbol: 'BTCUSDT', price: '97000.10000000' });
    };
    await expect(fetchPrice(fetch, 'BTC/USDT')).resolves.toBe('97000.1');
    expect(urls[0]).toContain('symbol=BTCUSDT');
  });

  it('fails when Binance refuses', async () => {
    await expect(fetchPrice(() => json({ code: 0 }, 451), 'BTC/USDT')).rejects.toThrow('451');
  });
});

describe('runDemoMarket', () => {
  const fetch: Fetch = (url) =>
    url.includes('klines')
      ? json([[60_000, '100', '101', '99', '100.5', '1', 119_999]])
      : json({ price: '100.5' });

  it('hands each instrument its price and closed candles', async () => {
    const applied: unknown[] = [];
    const store: MarketStore = {
      symbols: () => Promise.resolve(['BTC/USDT', 'ETH/USDT']),
      apply: (symbol, price, candles) => {
        applied.push([symbol, price, candles.length]);
        return Promise.resolve(1);
      },
    };
    const run = await runDemoMarket({ store, fetch, now: () => 200_000 });
    expect(applied).toEqual([
      ['BTC/USDT', '100.5', 1],
      ['ETH/USDT', '100.5', 1],
    ]);
    expect(run).toEqual({ checked: ['BTC/USDT', 'ETH/USDT'], closed: 2, failed: [] });
  });

  it('goes on with the others when one fails, and never prices an unknown instrument', async () => {
    const store: MarketStore = {
      symbols: () => Promise.resolve(['XAU/USD', 'BTC/USDT']),
      apply: () => Promise.reject(new Error('database down')),
    };
    const run = await runDemoMarket({ store, fetch, now: () => 200_000 });
    expect(run.checked).toEqual([]);
    expect(run.failed.map((f) => f.symbol)).toEqual(['XAU/USD', 'BTC/USDT']);
  });
});

describe('parseCommand', () => {
  const requestId = '00000000-0000-4000-8000-000000000001';

  it('reads an opening order', () => {
    expect(
      parseCommand({
        action: 'open',
        symbol: 'BTC/USDT',
        side: 'buy',
        margin: '100',
        leverage: 5,
        stopLoss: '',
        takeProfit: '120000',
        requestId,
        price: '1',
      }),
    ).toEqual({
      action: 'open',
      symbol: 'BTC/USDT',
      side: 'buy',
      margin: '100',
      leverage: 5,
      stopLoss: null,
      takeProfit: '120000',
      requestId,
      competition: null,
    });
  });

  it('reads the competition whose account trades', () => {
    const command = parseCommand({
      action: 'open',
      symbol: 'BTC/USDT',
      side: 'buy',
      margin: '100',
      leverage: 2,
      requestId,
      competition: 12,
    });
    expect(rpcFor(command, 'user', '97000').args.p_competition).toBe(12);
  });

  it('reads a pending order, and sends it with the price read on the server', () => {
    const command = parseCommand({
      action: 'place',
      symbol: 'BTC/USDT',
      side: 'sell',
      orderType: 'stop',
      level: '95000.5',
      margin: '250',
      leverage: 3,
      stopLoss: '99000',
      requestId,
      price: '1',
    });
    expect(command).toEqual({
      action: 'place',
      symbol: 'BTC/USDT',
      side: 'sell',
      orderType: 'stop',
      level: '95000.5',
      margin: '250',
      leverage: 3,
      stopLoss: '99000',
      takeProfit: null,
      requestId,
      competition: null,
    });
    expect(rpcFor(command, 'user', '97000')).toEqual({
      name: 'demo_place_order',
      args: {
        p_user: 'user',
        p_symbol: 'BTC/USDT',
        p_side: 'sell',
        p_order_type: 'stop',
        p_level: '95000.5',
        p_margin: '250',
        p_leverage: 3,
        p_stop_loss: '99000',
        p_take_profit: null,
        p_price: '97000',
        p_request_id: requestId,
        p_competition: null,
      },
    });
  });

  it('never takes a price from the browser', () => {
    const command = parseCommand({
      action: 'close',
      symbol: 'ETH/USDT',
      position: 7,
      percent: '50',
      requestId,
      price: '1',
    });
    expect(rpcFor(command, 'user', '3000').args.p_price).toBe('3000');
  });

  it.each([
    null,
    { action: 'open' },
    { action: 'open', symbol: 'XAU/USD', side: 'buy', margin: '1', leverage: 1, requestId },
    { action: 'open', symbol: 'BTC/USDT', side: 'up', margin: '1', leverage: 1, requestId },
    { action: 'open', symbol: 'BTC/USDT', side: 'buy', margin: '-1', leverage: 1, requestId },
    { action: 'open', symbol: 'BTC/USDT', side: 'buy', margin: '1', leverage: 1.5, requestId },
    {
      action: 'open',
      symbol: 'BTC/USDT',
      side: 'buy',
      margin: '1',
      leverage: 1,
      requestId,
      competition: '3',
    },
    {
      action: 'open',
      symbol: 'BTC/USDT',
      side: 'buy',
      margin: '1',
      leverage: 1,
      requestId,
      competition: 0,
    },
    { action: 'close', symbol: 'BTC/USDT', position: '7', percent: '50', requestId },
    { action: 'close', symbol: 'BTC/USDT', position: 7, percent: '50', requestId: 'x' },
    { action: 'withdraw', symbol: 'BTC/USDT', requestId },
    {
      action: 'place',
      symbol: 'BTC/USDT',
      side: 'buy',
      margin: '1',
      leverage: 1,
      level: '9',
      requestId,
    },
    {
      action: 'place',
      symbol: 'BTC/USDT',
      side: 'buy',
      orderType: 'market',
      level: '9',
      margin: '1',
      leverage: 1,
      requestId,
    },
    {
      action: 'place',
      symbol: 'BTC/USDT',
      side: 'buy',
      orderType: 'limit',
      level: '9e3',
      margin: '1',
      leverage: 1,
      requestId,
    },
  ])('refuses %j', (body) => {
    expect(() => parseCommand(body)).toThrow('bad_input');
  });
});

describe('demoErrorOf', () => {
  it.each([
    [{ code: 'PT503', message: 'closed' }, 'feature_closed'],
    [{ code: 'PT409', hint: 'not_enough' }, 'not_enough'],
    [{ code: '22023', hint: 'below_min' }, 'below_min'],
    [{ code: '22023', hint: null }, 'bad_input'],
    [{ code: 'XX000', hint: 'something else' }, 'failed'],
    ['not json', 'failed'],
  ])('%j is %s', (body, expected) => {
    expect(demoErrorOf(body)).toBe(expected);
  });
});
