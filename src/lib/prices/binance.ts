import type { Candle, CandleInterval, FeedHandlers, MarketSymbol, PriceSource } from './source';

/*
 * Binance's public market-data endpoints: no account, no key, read only. The ".vision"
 * hosts serve market data and nothing else.
 */
const REST = 'https://data-api.binance.vision/api/v3/klines';
const STREAM = 'wss://data-stream.binance.vision/stream';
/** The one web origin the browser fetches from; the end-to-end tests allow it by name. */
export const priceFeedOrigin = new URL(REST).origin;
const CANDLES = 300;
/** Waits between reconnection attempts grow to this, in milliseconds. */
const MAX_RETRY = 30_000;

const pair = (symbol: MarketSymbol) => symbol.replace('/', '');

/** A Binance kline row: [open time ms, open, high, low, close, ...]. */
type KlineRow = [number, string, string, string, string, ...unknown[]];

function toCandle(openTimeMs: number, o: string, h: string, l: string, c: string): Candle {
  return {
    time: Math.floor(openTimeMs / 1000),
    open: Number(o),
    high: Number(h),
    low: Number(l),
    close: Number(c),
  };
}

type StreamMessage =
  | { data: { e: 'kline'; k: { t: number; o: string; h: string; l: string; c: string } } }
  | { data: { e: '24hrTicker'; c: string; P: string } };

export const binancePrices: PriceSource = {
  name: 'Binance',

  async history(symbol: MarketSymbol, interval: CandleInterval, signal: AbortSignal) {
    const query = new URLSearchParams({
      symbol: pair(symbol),
      interval,
      limit: String(CANDLES),
    });
    const response = await fetch(`${REST}?${query}`, { signal, cache: 'no-store' });
    if (!response.ok) throw new Error(`Binance klines: ${response.status}`);
    const rows = (await response.json()) as KlineRow[];
    return rows.map(([time, o, h, l, c]) => toCandle(time, o, h, l, c));
  },

  subscribe(symbol: MarketSymbol, interval: CandleInterval, handlers: FeedHandlers) {
    const name = pair(symbol).toLowerCase();
    const url = `${STREAM}?streams=${name}@kline_${interval}/${name}@ticker`;
    let socket: WebSocket | null = null;
    let retry = 1000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    const connect = () => {
      handlers.onStatus('connecting');
      socket = new WebSocket(url);
      socket.onopen = () => {
        retry = 1000;
        handlers.onStatus('live');
      };
      socket.onmessage = (event: MessageEvent<string>) => {
        const { data } = JSON.parse(event.data) as StreamMessage;
        if (data.e === 'kline') {
          const { t, o, h, l, c } = data.k;
          handlers.onCandle(toCandle(t, o, h, l, c));
        } else if (data.e === '24hrTicker') {
          handlers.onQuote({ last: data.c, changePercent: data.P });
        }
      };
      socket.onclose = () => {
        if (stopped) return;
        handlers.onStatus('offline');
        timer = setTimeout(connect, retry);
        retry = Math.min(retry * 2, MAX_RETRY);
      };
    };

    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      socket?.close();
    };
  },
};
