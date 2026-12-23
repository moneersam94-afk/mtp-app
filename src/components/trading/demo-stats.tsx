'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';

import { Amount, ProfitLoss } from '@/components/ui/amount';
import { DataTable, Disclosure } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import type { Locale } from '@/i18n/routing';
import { cn } from '@/lib/utils';

import { Money, usdt } from './demo-parts';
import type { DemoCurvePoint, DemoStats } from './demo-types';

/** "50.00" as "50%", "33.33" as "33.33%"; isolated so Arabic text keeps the digits in order. */
function percentShown(value: string): string {
  const trimmed = value.includes('.') ? value.replace(/\.?0+$/, '') : value;
  return `⁦${trimmed}%⁩`;
}

// The box is h-45 (180 px at the default text size); the curve fills what it measures.
const PAD = { top: 16, bottom: 24, start: 8, end: 8 };

/**
 * The period's balance after each closed position, as a line. One series, so no legend;
 * the line uses the space's accent, guides and text the system's quiet tokens. The points
 * are evenly spaced, one per close. A crosshair snaps to the nearest close; the same points
 * are in a table under it.
 */
function BalanceCurve({ points }: { points: DemoCurvePoint[] }) {
  const t = useTranslations('trading.stats');
  const locale = useLocale() as Locale;
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) =>
      setSize({ width: entry?.contentRect.width ?? 0, height: entry?.contentRect.height ?? 0 }),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Only where to draw: pixel positions, never an amount anyone reads. Every amount shown
  // comes from the exact text through the money library.
  const values = points.map((point) => Number(point.balance));
  const start = values[0] ?? 0;
  const low = Math.min(...values);
  const high = Math.max(...values);
  // A flat curve still gets some room above and below.
  const span = high === low ? Math.abs(start) * 0.01 + 1 : high - low;
  const top = high + span * 0.1;
  const bottom = low - span * 0.1;

  const { width, height } = size;
  const plotWidth = Math.max(width - PAD.start - PAD.end, 1);
  const plotHeight = Math.max(height - PAD.top - PAD.bottom, 1);
  const x = (index: number) =>
    PAD.start + (points.length === 1 ? plotWidth / 2 : (plotWidth * index) / (points.length - 1));
  const y = (value: number) => PAD.top + ((top - value) / (top - bottom)) * plotHeight;
  const path = values.map((value, index) => `${index ? 'L' : 'M'}${x(index)},${y(value)}`).join('');
  const last = values.length - 1;

  function track(event: PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const offset = event.clientX - rect.left - PAD.start;
    const step = points.length > 1 ? plotWidth / (points.length - 1) : plotWidth;
    setHover(Math.min(Math.max(Math.round(offset / step), 0), last));
  }

  const shown = hover === null ? null : points[hover];
  const nowValue = usdt(points[last]?.balance ?? '');
  const shownValue = shown ? usdt(shown.balance) : null;

  return (
    <div className="flex flex-col gap-3">
      {/* Time runs left to right in both languages, as on the market chart. */}
      <div ref={box} dir="ltr" className="relative h-45 w-full">
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={t('curveLabel')}
            className="touch-none overflow-visible"
            onPointerMove={track}
            onPointerDown={track}
            onPointerLeave={() => setHover(null)}
          >
            {/* The balance the period began with: the line to beat. */}
            <line
              x1={PAD.start}
              x2={width - PAD.end}
              y1={y(start)}
              y2={y(start)}
              className="stroke-border"
              strokeWidth={1}
            />
            <path
              d={path}
              fill="none"
              className="stroke-primary"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            <circle
              cx={x(last)}
              cy={y(values[last] ?? start)}
              r={4}
              className="fill-primary stroke-card"
              strokeWidth={2}
            />
            {hover !== null && (
              <>
                <line
                  x1={x(hover)}
                  x2={x(hover)}
                  y1={PAD.top}
                  y2={height - PAD.bottom}
                  className="stroke-muted-foreground"
                  strokeWidth={1}
                />
                <circle
                  cx={x(hover)}
                  cy={y(values[hover] ?? start)}
                  r={5}
                  className="fill-primary stroke-card"
                  strokeWidth={2}
                />
              </>
            )}
          </svg>
        )}
        {shown && shownValue && hover !== null && (
          <div
            role="status"
            className={cn(
              'pointer-events-none absolute top-0 flex flex-col rounded-xl bg-card px-3 py-2 text-sm shadow-floating',
              // The opposite corner from the point, so the finger never covers either.
              x(hover) > width / 2 ? 'start-0' : 'end-0',
            )}
          >
            <span className="font-semibold">
              <Amount value={shownValue} precision="short" /> USDT
            </span>
            <span className="text-muted-foreground">
              {hover === 0 ? t('curveStart') : t('curveAfter', { count: hover })}
            </span>
          </div>
        )}
      </div>
      <p className="flex flex-wrap justify-between gap-2 text-sm text-muted-foreground">
        <span>{t('curveStartLine')}</span>
        <span>
          {t('curveNow')}{' '}
          <span className="font-semibold text-foreground">
            {nowValue ? <Amount value={nowValue} precision="short" /> : '—'} USDT
          </span>
        </span>
      </p>
      <Disclosure summary={t('asTable')}>
        <DataTable
          caption={t('curveLabel')}
          columns={[
            { key: 'step', label: t('step') },
            { key: 'at', label: t('at'), date: true },
            { key: 'balance', label: t('balance'), numeric: true },
          ]}
          rows={points.map((point, index) => ({
            id: String(index),
            cells: {
              step: index === 0 ? t('curveStart') : t('curveAfter', { count: index }),
              at: <LocalTime iso={point.at} locale={locale} />,
              balance: <Money value={point.balance} />,
            },
          }))}
        />
      </Disclosure>
    </div>
  );
}

function Figure({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 basis-36 flex-col gap-1 rounded-2xl bg-card p-4 sm:basis-48">
      <dt className="text-sm text-muted-foreground">{term}</dt>
      <dd className="font-display text-lg font-semibold wrap-anywhere">{children}</dd>
    </div>
  );
}

const Result = ({ value }: { value: string | null }) => {
  const amount = value === null ? null : usdt(value);
  return amount ? <ProfitLoss value={amount} /> : <span>—</span>;
};

/**
 * The person's personal demo trading figures for the current period (redesign step 9b-2):
 * since the last reset, personal trading only, without the manager's trades.
 */
export function DemoStatsSection({ stats }: { stats: DemoStats }) {
  const t = useTranslations('trading.stats');
  const locale = useLocale() as Locale;

  return (
    <section aria-labelledby="stats-title" className="flex flex-col gap-3" data-testid="demo-stats">
      <div className="flex flex-col gap-1">
        <h2 id="stats-title" className="text-lg font-semibold">
          {t('title')}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t('since')} <LocalTime iso={stats.period_started_at} locale={locale} />
          {' · '}
          {t('scope')}
        </p>
      </div>
      {stats.closed_count === 0 ? (
        <p className="rounded-2xl bg-card p-4 text-muted-foreground">{t('empty')}</p>
      ) : (
        <>
          <dl className="flex flex-wrap gap-3">
            <Figure term={t('winRate')}>
              {stats.win_rate === null ? '—' : percentShown(stats.win_rate)}
              <span className="block text-sm font-normal text-muted-foreground">
                {t('winsOf', { wins: stats.wins, count: stats.closed_count })}
              </span>
            </Figure>
            <Figure term={t('total')}>
              <Result value={stats.total_pnl} />
            </Figure>
            <Figure term={t('drawdown')}>{percentShown(stats.max_drawdown_percent)}</Figure>
            <Figure term={t('best')}>
              <Result value={stats.best} />
            </Figure>
            <Figure term={t('worst')}>
              <Result value={stats.worst} />
            </Figure>
            <Figure term={t('closed')}>
              <bdi dir="ltr" className="tabular-nums">
                {stats.closed_count}
              </bdi>
            </Figure>
          </dl>
          <div className="flex flex-col gap-2 rounded-2xl bg-card p-4">
            <h3 className="font-semibold">{t('curveTitle')}</h3>
            <BalanceCurve points={stats.curve} />
          </div>
        </>
      )}
    </section>
  );
}
