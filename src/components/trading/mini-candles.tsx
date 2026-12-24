'use client';

import { useEffect, useState } from 'react';

import { binancePrices } from '@/lib/prices/binance';
import { marketSymbols, type Candle, type MarketSymbol } from '@/lib/prices/source';
import { cn } from '@/lib/utils';

const SHOWN = 24;
const STEP = 10;
const HEIGHT = 56;

const isMarket = (instrument: string): instrument is MarketSymbol =>
  (marketSymbols as readonly string[]).includes(instrument);

/**
 * The last day of hourly candles on a trade card, for the markets that have a price feed.
 * Display only, like the chart on "My trading": no figure here is used for money. Nothing is
 * shown for other markets (metals and FX wait for their provider) or when the feed fails.
 */
export function MiniCandles({ instrument, label }: { instrument: string; label: string }) {
  const symbol = isMarket(instrument) ? instrument : null;
  const [candles, setCandles] = useState<Candle[] | null>(null);

  useEffect(() => {
    if (!symbol) return;
    const controller = new AbortController();
    binancePrices.history(symbol, '1h', controller.signal).then(
      (rows) => setCandles(rows.slice(-SHOWN)),
      () => setCandles([]),
    );
    return () => controller.abort();
  }, [symbol]);

  if (!symbol || (candles && candles.length < 2)) return null;
  if (!candles) return <div aria-hidden="true" className="h-14 rounded-xl bg-muted" />;

  const low = Math.min(...candles.map((candle) => candle.low));
  const span = Math.max(...candles.map((candle) => candle.high)) - low || 1;
  const y = (price: number) => 2 + (1 - (price - low) / span) * (HEIGHT - 4);

  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${candles.length * STEP} ${HEIGHT}`}
      preserveAspectRatio="none"
      className="h-14 w-full"
    >
      {candles.map((candle, index) => {
        const up = candle.close >= candle.open;
        const x = index * STEP + STEP / 2;
        const top = y(Math.max(candle.open, candle.close));
        return (
          <g key={candle.time} className={cn(up ? 'text-profit' : 'text-loss')}>
            <line
              x1={x}
              x2={x}
              y1={y(candle.high)}
              y2={y(candle.low)}
              stroke="currentColor"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
            <rect
              x={x - 3}
              y={top}
              width="6"
              height={Math.max(1, y(Math.min(candle.open, candle.close)) - top)}
              rx="1"
              fill="currentColor"
            />
          </g>
        );
      })}
    </svg>
  );
}
