'use client';

import { ExternalLink } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Notice } from '@/components/ui/display';
import { binancePrices } from '@/lib/prices/binance';
import {
  candleIntervals,
  marketSymbols,
  type CandleInterval,
  type FeedStatus,
  type MarketSymbol,
  type Quote,
} from '@/lib/prices/source';
import { cn } from '@/lib/utils';

import { PriceChart } from './price-chart';

// Display only: Intl formats the provider's text for reading; nothing is computed from it.
const priceFormat = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** A row of chips inside the chart card; the chosen one is pressed. It scrolls when they do not fit. */
function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  name,
  spoken,
  ltr = false,
}: {
  label: string;
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
  name: (option: T) => string;
  /** The full name, when the visible one is shortened. */
  spoken?: (option: T) => string;
  /** Market names read left to right in both languages. */
  ltr?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="scrollbar-none flex min-w-0 gap-1 overflow-x-auto"
    >
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === value}
          aria-label={spoken?.(option)}
          onClick={() => onChange(option)}
          className={cn(
            'flex min-h-touch min-w-touch shrink-0 pressable items-center justify-center rounded-full px-3 text-sm font-semibold',
            option === value
              ? 'bg-tint/15 text-tint ring-1 ring-tint/30'
              : 'text-muted-foreground hover:bg-muted hover:text-foreground',
          )}
        >
          {ltr ? <bdi dir="ltr">{name(option)}</bdi> : name(option)}
        </button>
      ))}
    </div>
  );
}

/** The change over 24 hours: sign, arrow and word carry it; the color only repeats it. */
function Change({ percent }: { percent: string }) {
  const t = useTranslations('trading.market');
  const value = Number(percent);
  const shown = priceFormat.format(Math.abs(value));
  if (value === 0) return <bdi className="tabular-nums">{`${shown}%`}</bdi>;
  const up = value > 0;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 font-semibold',
        up ? 'text-profit' : 'text-loss',
      )}
    >
      <span className="sr-only">{t(up ? 'up' : 'down')}</span>
      <bdi dir="ltr" className="inline-flex items-center gap-1 tabular-nums">
        <svg aria-hidden="true" viewBox="0 0 10 10" className="size-3 fill-current">
          <path d={up ? 'M5 1 9 8H1z' : 'M5 9 9 2H1z'} />
        </svg>
        {`${up ? '+' : '−'}${shown}%`}
      </bdi>
    </span>
  );
}

const statusDot: Record<FeedStatus, string> = {
  connecting: 'bg-input',
  live: 'bg-profit',
  offline: 'bg-loss',
};

/**
 * The market picker, the live price and the chart. Prices are for display only. A parent
 * that needs the chosen market (the demo order ticket) passes `symbol` and `onSymbolChange`.
 */
export function MarketView({
  symbol: chosen,
  onSymbolChange,
}: {
  symbol?: MarketSymbol;
  onSymbolChange?: (symbol: MarketSymbol) => void;
} = {}) {
  const t = useTranslations('trading.market');
  const [own, setOwn] = useState<MarketSymbol>(marketSymbols[0]);
  const symbol = chosen ?? own;
  const [interval, setSpan] = useState<CandleInterval>('1h');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [status, setStatus] = useState<FeedStatus>('connecting');
  const [failed, setFailed] = useState(false);

  const choose = (next: MarketSymbol) => {
    if (next === symbol) return;
    setOwn(next);
    onSymbolChange?.(next);
    setQuote(null);
    setFailed(false);
  };

  return (
    <section aria-labelledby="market-title" className="flex flex-col gap-3">
      <h2 id="market-title" className="sr-only">
        {t('title')}
      </h2>
      <div className="flex flex-col gap-3 rounded-2xl bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Segmented
            label={t('symbol')}
            options={marketSymbols}
            value={symbol}
            onChange={choose}
            name={(option) => option}
            ltr
          />
          <span
            data-testid="market-status"
            className="inline-flex items-center gap-2 rounded-full bg-muted px-3 py-1 text-sm"
          >
            <span aria-hidden="true" className={cn('size-2 rounded-full', statusDot[status])} />
            {t(`status.${status}`)}
          </span>
        </div>
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-col">
            <span className="sr-only">
              <bdi dir="ltr">{symbol}</bdi>
            </span>
            <p aria-live="off" className="flex flex-wrap items-baseline gap-x-3">
              <bdi
                dir="ltr"
                data-testid="market-price"
                className="font-display text-2xl font-semibold wrap-anywhere tabular-nums"
              >
                {quote ? priceFormat.format(Number(quote.last)) : '—'}
              </bdi>
              {quote && (
                <span className="text-sm">
                  <span className="sr-only">{t('change')}: </span>
                  <Change percent={quote.changePercent} />
                </span>
              )}
            </p>
          </div>
          <Segmented
            label={t('interval')}
            options={candleIntervals}
            value={interval}
            onChange={setSpan}
            name={(option) => t(`intervalsShort.${option}`)}
            spoken={(option) => t(`intervals.${option}`)}
          />
        </div>

        {failed ? (
          <Notice kind="error" title={t('failedTitle')}>
            {t('failedText')}
          </Notice>
        ) : (
          <PriceChart
            key={`${symbol}-${interval}`}
            source={binancePrices}
            symbol={symbol}
            interval={interval}
            label={t('chartLabel', { symbol, interval: t(`intervals.${interval}`) })}
            onQuote={setQuote}
            onStatus={setStatus}
            onHistoryFailed={() => setFailed(true)}
          />
        )}
      </div>
      <p className="px-1 text-sm text-muted-foreground">
        {t('displayOnly', { source: binancePrices.name })}{' '}
        <a
          href="https://www.tradingview.com/"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-touch items-center gap-1 underline underline-offset-4"
        >
          <span>
            {t.rich('credit', {
              name: (chunks) => <bdi dir="ltr">{chunks}</bdi>,
            })}
          </span>
          <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
        </a>
      </p>
    </section>
  );
}
