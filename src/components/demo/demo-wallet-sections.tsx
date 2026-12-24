import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  CandlestickChart,
  GraduationCap,
  Ticket,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { Amount, ProfitLoss } from '@/components/ui/amount';
import { buttonStyles } from '@/components/ui/button-styles';
import { Notice } from '@/components/ui/display';
import { InfoTip } from '@/components/ui/overlay';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { parseUsdt } from '@/lib/money';
import { formatUsdt } from '@/lib/money/format';
import { screens } from '@/lib/navigation';
import { cn } from '@/lib/utils';
import { heroResultTone } from '@/components/wallet/result-tone';

import type { DemoMovement, DemoSummary, DemoWallet } from './types';

/** The demo total on the brand card with this period's result under it, then two tiles. */
export async function DemoWalletSummary({
  locale,
  wallet,
}: {
  locale: Locale;
  wallet: DemoWallet;
}) {
  const t = await getTranslations({ locale, namespace: 'demo.wallet' });
  const money = await getTranslations({ locale, namespace: 'money' });
  const shell = await getTranslations({ locale, namespace: 'shell' });
  const total = formatUsdt(parseUsdt(wallet.total), 'short').text;
  const [whole, cents] = total.split('.');
  const period = formatUsdt(parseUsdt(wallet.period_result), 'short');
  const PeriodIcon = period.sign === 'negative' ? TrendingDown : TrendingUp;
  return (
    <div className="flex flex-col gap-3">
      <section
        aria-labelledby="demo-balances-title"
        className="hero-card flex flex-col gap-4 rounded-2xl p-5 shadow-floating sm:p-6"
      >
        <div className="relative flex flex-wrap items-center justify-between gap-2">
          <h2 id="demo-balances-title" className="min-w-0 text-sm text-on-hero-secondary">
            {t('total')}
          </h2>
          <InfoTip label={shell('moreInfo')}>{t('virtualNote')}</InfoTip>
        </div>
        <p data-testid="demo-total" className="relative flex flex-wrap items-baseline gap-x-2">
          <bdi
            dir="ltr"
            className={cn(
              'font-display font-semibold wrap-anywhere tabular-nums',
              total.length > 9 ? 'amount-hero-long' : 'amount-hero',
            )}
          >
            {whole}
            <span className="text-on-hero-secondary">.{cents}</span>
          </bdi>
          <span className="text-base text-on-hero-secondary">{money('unit')}</span>
        </p>
        <div className="relative flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
          <p
            className={cn(
              'inline-flex max-w-full flex-wrap items-center gap-x-2 rounded-2xl px-3 py-1.5 ring-1',
              heroResultTone(period.sign).chip,
            )}
          >
            <PeriodIcon
              aria-hidden="true"
              className={cn('size-4 shrink-0', heroResultTone(period.sign).text)}
            />
            <span className="text-on-hero-secondary">{t('periodResult')}</span>
            <bdi
              dir="ltr"
              data-testid="demo-period-result"
              className={cn(
                'font-display font-semibold tabular-nums',
                heroResultTone(period.sign).text,
              )}
            >
              {period.sign === 'negative' ? '−' : period.sign === 'positive' ? '+' : ''}
              {period.text}
            </bdi>
          </p>
          <p className="inline-flex flex-wrap items-center gap-x-2 text-on-hero-secondary">
            {t('periodStart')}
            <LocalTime iso={wallet.period_started_at} locale={locale} />
          </p>
        </div>
      </section>
      <dl className="grid grid-cols-2 gap-2">
        {(
          [
            ['available', 'demo-available', wallet.available],
            ['in_trades', 'demo-in-trades', wallet.in_trades],
          ] as const
        ).map(([key, testId, value]) => (
          <div key={key} className="flex min-w-0 flex-col gap-2 rounded-2xl bg-card p-3 sm:p-4">
            <dt className="text-sm text-muted-foreground">{t(key)}</dt>
            <dd
              data-testid={testId}
              className="font-display text-lg font-semibold wrap-anywhere sm:text-xl"
            >
              <Amount value={parseUsdt(value)} precision="short" />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** The ways out of the wallet, as large buttons under the card. */
export async function DemoWalletLinks({ locale }: { locale: Locale }) {
  const t = await getTranslations({ locale, namespace: 'demo.wallet' });
  const links = [
    { href: screens.demoTrades, label: t('toTrades'), Icon: Ticket },
    { href: screens.demoTrading, label: t('toTrading'), Icon: CandlestickChart },
    { href: screens.academy, label: t('toAcademy'), Icon: GraduationCap },
  ] as const;
  return (
    <ul className="flex gap-2">
      {links.map(({ href, label, Icon }, index) => (
        <li key={href} className="min-w-0 flex-auto">
          <Link
            href={href}
            className={cn(
              buttonStyles({ variant: index === 0 ? 'primary' : 'secondary' }),
              'h-full min-h-14 w-full gap-1 px-1.5 text-sm wrap-anywhere sm:gap-1.5 sm:px-2 sm:text-base',
              index > 0 && 'glass-edge',
            )}
          >
            <Icon aria-hidden="true" className="size-4 shrink-0 sm:size-5" />
            {label}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * "If it were real": each closed demo trade's real result applied to an amount the admin set.
 * Hidden until the admin sets its values and its note; before enough trades, a progress line.
 */
export async function DemoSummaryCard({
  locale,
  summary,
}: {
  locale: Locale;
  summary: DemoSummary;
}) {
  if (!summary.summary_open || summary.needed === null || summary.amount === null) return null;
  const t = await getTranslations({ locale, namespace: 'demo.summary' });
  const ready = summary.closed_trades >= summary.needed && summary.if_real_net !== null;
  const note = (locale === 'ar' ? summary.note_ar : summary.note_en) ?? summary.note_ar;

  return (
    <section
      aria-labelledby="demo-summary-title"
      data-testid="demo-summary"
      className="flex flex-col gap-3 rounded-2xl bg-card p-4 sm:p-5"
    >
      <h2 id="demo-summary-title" className="text-lg font-semibold">
        {t('title')}
      </h2>
      {ready && summary.if_real_net !== null ? (
        <>
          <p className="text-muted-foreground">
            {t('text', { amount: formatUsdt(parseUsdt(summary.amount), 'short').text })}
          </p>
          <p data-testid="demo-if-real" className="font-display text-lg sm:text-2xl">
            <ProfitLoss value={parseUsdt(summary.if_real_net)} />
          </p>
          <p className="text-sm text-muted-foreground">
            {t('count', {
              closed: summary.closed_trades,
              wins: summary.wins,
              losses: summary.losses,
            })}
          </p>
          {note && <p className="rounded-xl bg-muted p-3 text-sm text-muted-foreground">{note}</p>}
          <Link
            href={screens.realTrades}
            className={buttonStyles({ variant: 'secondary', className: 'self-start' })}
          >
            {t('toReal')}
          </Link>
        </>
      ) : (
        <p data-testid="demo-summary-progress" className="text-muted-foreground">
          {t('progress', { closed: summary.closed_trades, needed: summary.needed })}
        </p>
      )}
    </section>
  );
}

const kindIcon = {
  start: ArrowDownLeft,
  reset: ArrowLeftRight,
  join: ArrowUpRight,
  refund: ArrowDownLeft,
  result: ArrowDownLeft,
  correction: ArrowLeftRight,
  // Personal trading (steps 9b-1 and 9b-2).
  open: ArrowUpRight,
  close: ArrowDownLeft,
  order: ArrowUpRight,
  order_cancel: ArrowDownLeft,
} as const;
type Kind = keyof typeof kindIcon;

/**
 * The last demo movements, newest first. Joining a trade, opening a position and placing an
 * order move money into trades, and a refund or an ended order moves it back: shown as moves.
 */
export async function DemoHistory({ locale, rows }: { locale: Locale; rows: DemoMovement[] }) {
  const t = await getTranslations({ locale, namespace: 'demo.history' });
  return (
    <section aria-labelledby="demo-history-title" className="flex flex-col gap-3">
      <h2 id="demo-history-title" className="text-lg font-semibold">
        {t('title')}
      </h2>
      {rows.length === 0 ? (
        <Notice title={t('empty')} />
      ) : (
        <ul data-testid="demo-history" className="flex flex-col gap-1.5">
          {rows.map((row) => {
            const kind = row.kind as Kind;
            const Icon = kindIcon[kind];
            // These only move money between free and in trades: shown as a move.
            const intoTrades = kind === 'join' || kind === 'open' || kind === 'order';
            const backToFree = kind === 'refund' || kind === 'order_cancel';
            const move = intoTrades ? 'inTrades' : backToFree ? 'toAvailable' : null;
            const change = parseUsdt(
              intoTrades
                ? row.in_trades_change
                : backToFree
                  ? row.available_change
                  : row.total_change,
            );
            return (
              <li
                key={row.id}
                className="flex flex-wrap items-start gap-x-3 gap-y-1 rounded-2xl bg-card p-3 sm:p-4"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'inline-flex size-11 shrink-0 items-center justify-center rounded-full',
                    move
                      ? 'bg-muted text-muted-foreground'
                      : change.isNegative()
                        ? 'bg-loss/15 text-loss'
                        : 'bg-profit/15 text-profit',
                  )}
                >
                  <Icon className="size-5" />
                </span>
                <div className="flex min-w-0 grow basis-32 flex-col">
                  <span className="font-semibold">{t(`kinds.${kind}`)}</span>
                  {row.instrument && (
                    <bdi dir="ltr" className="text-sm text-muted-foreground">
                      {row.code ? `${row.instrument} · ${row.code}` : row.instrument}
                    </bdi>
                  )}
                  <span className="text-sm text-muted-foreground">
                    <LocalTime iso={row.created_at} locale={locale} />
                  </span>
                </div>
                <span
                  data-testid="demo-history-amount"
                  className="ms-auto max-w-full shrink-0 font-display text-base font-semibold sm:text-lg"
                >
                  {move ? (
                    <span className="flex flex-col items-end">
                      <Amount value={change} />
                      <span className="text-sm font-normal text-muted-foreground">{t(move)}</span>
                    </span>
                  ) : (
                    <ProfitLoss value={change} />
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
