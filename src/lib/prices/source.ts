/**
 * Market prices for display: the chart and the price line on "My trading". Nothing here is
 * money. No order, balance or fee is ever worked out from these numbers; when execution
 * arrives (step 5b) the server takes its own price.
 *
 * Every provider sits behind PriceSource, so a second one (metals and FX, still to be
 * chosen) can be added without touching the screens.
 */

/** The markets the screen offers, in the order it shows them. */
export const marketSymbols = ['BTC/USDT', 'ETH/USDT'] as const;
export type MarketSymbol = (typeof marketSymbols)[number];

/** Candle lengths the chart offers. */
export const candleIntervals = ['15m', '1h', '4h', '1d'] as const;
export type CandleInterval = (typeof candleIntervals)[number];

/** One candle. `time` is the opening time in whole seconds, UTC. */
export type Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
};

/** The last price and the change over 24 hours, as the provider sent them (decimal text). */
export type Quote = {
  last: string;
  changePercent: string;
};

export type FeedStatus = 'connecting' | 'live' | 'offline';

export type FeedHandlers = {
  onCandle: (candle: Candle) => void;
  onQuote: (quote: Quote) => void;
  onStatus: (status: FeedStatus) => void;
};

export interface PriceSource {
  /** Shown in the credit line under the chart. */
  readonly name: string;
  /** Recent candles, oldest first. */
  history(symbol: MarketSymbol, interval: CandleInterval, signal: AbortSignal): Promise<Candle[]>;
  /** Live candles and quotes until the returned function is called. */
  subscribe(symbol: MarketSymbol, interval: CandleInterval, handlers: FeedHandlers): () => void;
}
