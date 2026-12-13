import { describe, expect, it } from 'vitest';

import {
  fetchBinance,
  fetchCoinbase,
  fetchCoinbaseCandles,
  fetchOkx,
  fetchOkxCandles,
  fetchSourceCandles,
  fetchSourcePrices,
  runHouseMarket,
  type Fetch,
  type HouseMarketStore,
} from './house-prices.ts';

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

/** Answers by the start of the address; anything else fails. */
function fakeFetch(routes: Record<string, () => Promise<Response>>, seen: string[] = []): Fetch {
  return (url) => {
    seen.push(url);
    const route = Object.keys(routes).find((prefix) => url.startsWith(prefix));
    return route ? routes[route]!() : Promise.reject(new Error(`unexpected ${url}`));
  };
}

const binance = 'https://data-api.binance.vision/api/v3/trades?symbol=BTCUSDT&limit=1';
const okx = 'https://www.okx.com/api/v5/market/ticker?instId=BTC-USDT';
const coinbase = 'https://api.exchange.coinbase.com/products/BTC-USDT/ticker';

describe('the sources', () => {
  it("reads Binance's last trade and its time", async () => {
    const seen: string[] = [];
    const fetch = fakeFetch(
      { [binance]: () => json([{ price: '97123.45000000', time: 1_700_000_000_123 }]) },
      seen,
    );
    await expect(fetchBinance(fetch, 'BTC/USDT')).resolves.toEqual({
      price: '97123.45',
      at: 1_700_000_000_123,
    });
    expect(seen).toEqual([binance]);
  });

  it("reads OKX's ticker, its time written as text", async () => {
    const fetch = fakeFetch({
      [okx]: () => json({ code: '0', data: [{ last: '97130.1', ts: '1700000000456' }] }),
    });
    await expect(fetchOkx(fetch, 'BTC/USDT')).resolves.toEqual({
      price: '97130.1',
      at: 1_700_000_000_456,
    });
  });

  it("reads Coinbase's ticker, its time in ISO 8601", async () => {
    const fetch = fakeFetch({
      [coinbase]: () => json({ price: '97125.00', time: '2023-11-14T22:13:20.789Z' }),
    });
    await expect(fetchCoinbase(fetch, 'BTC/USDT')).resolves.toEqual({
      price: '97125',
      at: 1_700_000_000_789,
    });
  });

  it.each([
    ['an HTTP error', () => json({}, 503)],
    ['no trade', () => json([])],
    ['no time', () => json([{ price: '1' }])],
    ['a price that is not a decimal', () => json([{ price: '1e5', time: 1 }])],
  ])('refuses %s from Binance', async (_case, answer) => {
    await expect(fetchBinance(fakeFetch({ [binance]: answer }), 'BTC/USDT')).rejects.toThrow();
  });

  it('refuses an OKX answer with an error code', async () => {
    const fetch = fakeFetch({ [okx]: () => json({ code: '51001', data: [] }) });
    await expect(fetchOkx(fetch, 'BTC/USDT')).rejects.toThrow();
  });
});

describe('fetchSourcePrices', () => {
  it('reads Binance and the second source the owner picked, and nothing else', async () => {
    const seen: string[] = [];
    const fetch = fakeFetch(
      {
        [binance]: () => json([{ price: '100', time: 1 }]),
        [okx]: () => json({ code: '0', data: [{ last: '101', ts: '2' }] }),
      },
      seen,
    );
    await expect(fetchSourcePrices(fetch, 'BTC/USDT', 'okx')).resolves.toEqual({
      prices: { binance: { price: '100', at: 1 }, okx: { price: '101', at: 2 } },
      errors: [],
    });
    expect(seen.sort()).toEqual([binance, okx].sort());
  });

  it('leaves out a source that fails, so the database never uses one alone', async () => {
    const fetch = fakeFetch({
      [binance]: () => json([{ price: '100', time: 1 }]),
      [coinbase]: () => json({}, 500),
    });
    const result = await fetchSourcePrices(fetch, 'BTC/USDT', 'coinbase');
    expect(result.prices).toEqual({ binance: { price: '100', at: 1 } });
    expect(result.errors).toHaveLength(1);
  });

  it('reads only Binance while no second source is picked', async () => {
    const seen: string[] = [];
    const fetch = fakeFetch({ [binance]: () => json([{ price: '100', time: 1 }]) }, seen);
    await expect(fetchSourcePrices(fetch, 'BTC/USDT', null)).resolves.toEqual({
      prices: { binance: { price: '100', at: 1 } },
      errors: [],
    });
    expect(seen).toEqual([binance]);
  });
});

const binanceCandles = 'https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT';
const okxCandles = 'https://www.okx.com/api/v5/market/candles?instId=BTC-USDT';
const coinbaseCandles =
  'https://api.exchange.coinbase.com/products/BTC-USDT/candles?granularity=60';
const NOW = 1_700_000_200_000;

describe('the candles', () => {
  it("reads OKX's closed candles, oldest first", async () => {
    const fetch = fakeFetch({
      [okxCandles]: () =>
        json({
          code: '0',
          data: [
            ['1700000160000', '102', '103', '101', '102.5', '1', '1', '1', '0'],
            ['1700000100000', '101', '102', '100', '101.5', '1', '1', '1', '1'],
            ['1700000040000', '100', '101', '99', '100.5', '1', '1', '1', '1'],
          ],
        }),
    });
    await expect(fetchOkxCandles(fetch, 'BTC/USDT', NOW)).resolves.toEqual([
      { t: 1_700_000_040_000, o: '100', h: '101', l: '99', c: '100.5' },
      { t: 1_700_000_100_000, o: '101', h: '102', l: '100', c: '101.5' },
    ]);
  });

  it("reads Coinbase's candles, written as numbers, low before high, without the running one", async () => {
    const fetch = fakeFetch({
      [coinbaseCandles]: () =>
        json([
          [1_700_000_160, 101, 103, 102, 102.5, 1],
          [1_700_000_100, 100, 102, 101, 101.5, 1],
        ]),
    });
    await expect(fetchCoinbaseCandles(fetch, 'BTC/USDT', NOW)).resolves.toEqual([
      { t: 1_700_000_100_000, o: '101', h: '102', l: '100', c: '101.5' },
    ]);
  });

  it('refuses a Coinbase price written in exponent form', async () => {
    const fetch = fakeFetch({
      [coinbaseCandles]: () => json([[1_700_000_100, 1e-7, 102, 101, 101.5, 1]]),
    });
    await expect(fetchCoinbaseCandles(fetch, 'BTC/USDT', NOW)).rejects.toThrow('Not a price');
  });

  it('refuses an OKX answer with an error code', async () => {
    const fetch = fakeFetch({ [okxCandles]: () => json({ code: '50011', data: [] }) });
    await expect(fetchOkxCandles(fetch, 'BTC/USDT', NOW)).rejects.toThrow();
  });

  it('leaves out a source whose candles fail', async () => {
    const fetch = fakeFetch({
      [binanceCandles]: () =>
        json([[1_700_000_100_000, '1', '2', '0.5', '1.5', '1', 1_700_000_159_999]]),
      [okxCandles]: () => json({}, 500),
    });
    const result = await fetchSourceCandles(fetch, 'BTC/USDT', 'okx', NOW);
    expect(result.candles).toEqual({
      binance: [{ t: 1_700_000_100_000, o: '1', h: '2', l: '0.5', c: '1.5' }],
    });
    expect(result.errors).toHaveLength(1);
  });
});

describe('runHouseMarket', () => {
  const market = {
    [binance]: () => json([{ price: '100', time: 1 }]),
    [okx]: () => json({ code: '0', data: [{ last: '100', ts: '1' }] }),
    [binanceCandles]: () =>
      json([[1_700_000_100_000, '1', '2', '0.5', '1.5', '1', 1_700_000_159_999]]),
    [okxCandles]: () =>
      json({ code: '0', data: [['1700000100000', '1', '2', '0.5', '1.5', '1', '1', '1', '1']] }),
  };

  it("hands each instrument's prices and candles to the database on its own", async () => {
    const applied: string[] = [];
    const store: HouseMarketStore = {
      symbols: () =>
        Promise.resolve([
          { symbol: 'BTC/USDT', second_source: 'okx' },
          { symbol: 'XAU/USD', second_source: 'okx' },
        ]),
      apply: (symbol, prices, candles) => {
        applied.push(
          `${symbol}:${Object.keys(prices).sort().join(',')}:${Object.keys(candles).sort().join(',')}`,
        );
        return Promise.resolve('ok');
      },
    };
    const run = await runHouseMarket({ store, fetch: fakeFetch(market), now: () => NOW });
    expect(applied).toEqual(['BTC/USDT:binance,okx:binance,okx']);
    expect(run.checked).toEqual([{ symbol: 'BTC/USDT', verdict: 'ok' }]);
    expect(run.failed).toEqual([{ symbol: 'XAU/USD', error: 'no price source' }]);
  });

  it('still hands over what it has when a source fails, so the database logs the outage', async () => {
    const store: HouseMarketStore = {
      symbols: () => Promise.resolve([{ symbol: 'BTC/USDT', second_source: 'okx' }]),
      apply: () => Promise.resolve('source_missing'),
    };
    const fetch = fakeFetch({
      [binance]: market[binance],
      [binanceCandles]: market[binanceCandles],
    });
    const run = await runHouseMarket({ store, fetch, now: () => NOW });
    expect(run.checked).toEqual([{ symbol: 'BTC/USDT', verdict: 'source_missing' }]);
    expect(run.failed).toHaveLength(2);
  });
});
