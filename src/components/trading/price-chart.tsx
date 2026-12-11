'use client';

import {
  CandlestickSeries,
  ColorType,
  createChart,
  type CandlestickData,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import { useEffect, useRef } from 'react';

import type {
  Candle,
  CandleInterval,
  FeedStatus,
  MarketSymbol,
  PriceSource,
  Quote,
} from '@/lib/prices/source';

/**
 * The chart library draws on a canvas and needs real colors, not class names. Each one is
 * read at runtime from a hidden element that wears the token, so the chart follows the
 * identity, light and dark, and the high-contrast set, with no color written here.
 */
const probes = {
  text: 'text-muted-foreground',
  grid: 'text-border',
  crosshair: 'text-input',
  up: 'text-profit',
  down: 'text-loss',
} as const;
type Palette = Record<keyof typeof probes, string>;

function readPalette(root: HTMLElement): Palette {
  const read = (key: keyof typeof probes) => {
    const probe = root.querySelector<HTMLElement>(`[data-probe="${key}"]`);
    return probe ? getComputedStyle(probe).color : '';
  };
  return {
    text: read('text'),
    grid: read('grid'),
    crosshair: read('crosshair'),
    up: read('up'),
    down: read('down'),
  };
}

function paint(chart: IChartApi, series: ISeriesApi<'Candlestick'>, palette: Palette) {
  chart.applyOptions({
    layout: {
      background: { type: ColorType.Solid, color: 'transparent' },
      textColor: palette.text,
    },
    grid: { vertLines: { visible: false }, horzLines: { color: palette.grid } },
    rightPriceScale: { borderColor: palette.grid },
    timeScale: { borderColor: palette.grid },
    crosshair: {
      vertLine: { color: palette.crosshair, labelBackgroundColor: palette.crosshair },
      horzLine: { color: palette.crosshair, labelBackgroundColor: palette.crosshair },
    },
  });
  series.applyOptions({
    upColor: palette.up,
    downColor: palette.down,
    wickUpColor: palette.up,
    wickDownColor: palette.down,
    borderVisible: false,
  });
}

// Display only, with thousands separators so long prices stay readable.
const axisFormat = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * The library shows times as they are given. Moving each candle by the person's own UTC
 * offset makes the axis read in their local time (times are stored and sent in UTC).
 */
const toChart = (candle: Candle): CandlestickData<UTCTimestamp> => ({
  ...candle,
  time: (candle.time - new Date(candle.time * 1000).getTimezoneOffset() * 60) as UTCTimestamp,
});

export function PriceChart({
  source,
  symbol,
  interval,
  label,
  onQuote,
  onStatus,
  onHistoryFailed,
}: {
  source: PriceSource;
  symbol: MarketSymbol;
  interval: CandleInterval;
  /** Read by screen readers: the chart itself is a picture. */
  label: string;
  onQuote: (quote: Quote) => void;
  onStatus: (status: FeedStatus) => void;
  onHistoryFailed: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // The latest handlers, so a new render never restarts the feed.
  const handlers = useRef({ onQuote, onStatus, onHistoryFailed });
  useEffect(() => {
    handlers.current = { onQuote, onStatus, onHistoryFailed };
  });

  useEffect(() => {
    const container = box.current;
    const holder = root.current;
    if (!container || !holder) return;

    const chart = createChart(container, {
      autoSize: true,
      // The credit under the chart (market-view) links to TradingView; the floating logo
      // repeated it as an unnamed 35 x 19 px link.
      layout: { attributionLogo: false },
      // Western digits in both languages.
      localization: {
        locale: 'en-US',
        priceFormatter: (price: number) => axisFormat.format(price),
      },
      timeScale: { timeVisible: interval !== '1d', secondsVisible: false },
      handleScale: { axisPressedMouseMove: false },
    });
    const series = chart.addSeries(CandlestickSeries);
    const repaint = () => paint(chart, series, readPalette(holder));
    repaint();

    // The app's own light/dark choice, and the system's when it follows the system.
    const themeWatch = new MutationObserver(repaint);
    themeWatch.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    const schemes = ['(prefers-color-scheme: dark)', '(prefers-contrast: more)'].map((query) =>
      window.matchMedia(query),
    );
    schemes.forEach((scheme) => scheme.addEventListener('change', repaint));

    const loading = new AbortController();
    let stop = () => {};
    source
      .history(symbol, interval, loading.signal)
      .then((candles) => {
        series.setData(candles.map(toChart));
        chart.timeScale().fitContent();
        stop = source.subscribe(symbol, interval, {
          onCandle: (candle) => series.update(toChart(candle)),
          onQuote: (quote) => handlers.current.onQuote(quote),
          onStatus: (status) => handlers.current.onStatus(status),
        });
      })
      .catch(() => {
        if (!loading.signal.aborted) handlers.current.onHistoryFailed();
      });

    return () => {
      loading.abort();
      stop();
      themeWatch.disconnect();
      schemes.forEach((scheme) => scheme.removeEventListener('change', repaint));
      chart.remove();
    };
  }, [source, symbol, interval]);

  return (
    <div ref={root}>
      {Object.entries(probes).map(([key, className]) => (
        <span key={key} hidden data-probe={key} className={className} />
      ))}
      {/* A chart reads left to right in both languages. */}
      <div ref={box} dir="ltr" role="img" aria-label={label} className="h-72 w-full sm:h-96" />
    </div>
  );
}
