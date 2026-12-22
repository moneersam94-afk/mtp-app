import { CandlestickChart, Sparkles } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { Amount, ProfitLoss } from '@/components/ui/amount';
import { buttonStyles } from '@/components/ui/button-styles';
import { Tag } from '@/components/ui/display';
import { InfoTip } from '@/components/ui/overlay';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { parseUsdt, subtractUsdt } from '@/lib/money';
import { screens } from '@/lib/navigation';
import { cn } from '@/lib/utils';

import type { MyTrade, TradingLimits } from './types';

type Level = 'bronze' | 'silver' | 'gold' | 'platinum' | 'diamond';
/** Level metals are for badges only, never for text. */
const levelDot: Record<Level, string> = {
  bronze: 'bg-level-bronze',
  silver: 'bg-level-silver',
  gold: 'bg-level-gold',
  platinum: 'bg-level-platinum',
  diamond: 'bg-level-diamond',
};
type Phase = 'scheduled' | 'accepting' | 'entry_closed' | 'executed' | 'closed' | 'cancelled';

/**
 * This week's trades on the brand card: how many are left, the level they come from, and the
 * fee and limit joining would use now. At zero, what a higher level gives.
 */
export async function LimitsSummary({ locale, limits }: { locale: Locale; limits: TradingLimits }) {
  const t = await getTranslations({ locale, namespace: 'trades' });
  const shell = await getTranslations({ locale, namespace: 'shell' });
  const total = limits.weekly_trades;
  const left = total === null ? null : Math.max(0, total - limits.used_this_week);
  const level = limits.level as Level;

  return (
    <div className="flex flex-col gap-3">
      <section
        aria-labelledby="limits-title"
        className="flex flex-col gap-3 rounded-2xl bg-card p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="limits-title" className="flex items-center text-sm text-muted-foreground">
            {t('limits.title')}
            <span className="-my-3">
              <InfoTip label={shell('moreInfo')}>{t('limits.feeNote')}</InfoTip>
            </span>
          </h2>
          <span className="inline-flex items-center gap-2 rounded-full bg-muted px-3 py-0.5 text-sm font-semibold">
            <span aria-hidden="true" className={cn('size-2.5 rounded-full', levelDot[level])} />
            <span className="sr-only">{t('limits.level')}: </span>
            <span data-testid="limits-level">{t(`limits.levels.${level}`)}</span>
          </span>
        </div>
        <div className="flex flex-col gap-2">
          <p className="flex flex-wrap items-baseline gap-x-3">
            <bdi
              dir="ltr"
              data-testid="limits-left"
              className="font-display text-2xl font-semibold tabular-nums"
            >
              {left === null ? '∞' : `${left}/${total}`}
            </bdi>
            <span className="text-sm text-muted-foreground">
              {left === null ? t('limits.unlimitedCaption') : t('limits.leftCaption')}
            </span>
          </p>
          {left !== null && total !== null && total > 0 && (
            // One mark per trade of the week; the number above says the same in words.
            <div aria-hidden="true" className="flex gap-1">
              {Array.from({ length: total }, (_, index) => (
                <span
                  key={index}
                  className={cn('h-1.5 flex-1 rounded-full', index < left ? 'bg-tint' : 'bg-muted')}
                />
              ))}
            </div>
          )}
          <p className="text-xs text-muted-foreground">{t('limits.quotaReset')}</p>
        </div>
        <dl className="flex flex-wrap gap-x-6 gap-y-3 border-t pt-3 text-sm">
          <div className="flex min-w-0 grow basis-24 flex-col">
            <dt className="text-muted-foreground">{t('limits.fee')}</dt>
            <dd className="font-semibold">
              <bdi className="tabular-nums" data-testid="limits-fee">
                {`${limits.performance_fee}%`}
              </bdi>
            </dd>
          </div>
          <div className="flex min-w-0 grow basis-24 flex-col">
            <dt className="text-muted-foreground">{t('limits.levelCap')}</dt>
            <dd className="font-semibold wrap-anywhere">
              {limits.level_trade_cap === null ? (
                t('limits.noLevelCap')
              ) : (
                <Amount value={parseUsdt(limits.level_trade_cap)} precision="short" />
              )}
            </dd>
          </div>
          <div className="flex min-w-0 grow basis-24 flex-col">
            <dt className="text-muted-foreground">{t('limits.available')}</dt>
            <dd className="font-semibold wrap-anywhere">
              <Amount value={parseUsdt(limits.available)} precision="short" />
            </dd>
          </div>
        </dl>
      </section>
      {left === 0 && (
        <div
          role="status"
          data-testid="quota-reached"
          className="flex flex-col gap-3 rounded-2xl bg-card p-4"
        >
          <div className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-tint text-on-tint"
            >
              <Sparkles className="size-5" />
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <p className="font-semibold">{t('status.quotaTitle')}</p>
              <p className="text-muted-foreground">{t('status.quotaText')}</p>
            </div>
          </div>
          <Link href={screens.levels} className={buttonStyles({ variant: 'secondary' })}>
            {t('status.quotaLink')}
          </Link>
        </div>
      )}
    </div>
  );
}

/** A closed trade's outcome for the person: the result, the fee and what came back. */
async function TradeOutcome({ locale, trade }: { locale: Locale; trade: MyTrade }) {
  const t = await getTranslations({ locale, namespace: 'trades.mine' });
  if (trade.result_percent === null || trade.returned === null) return null;
  const result = subtractUsdt(parseUsdt(trade.profit ?? '0'), parseUsdt(trade.loss ?? '0'));

  return (
    <dl
      className="flex flex-wrap gap-x-4 gap-y-2 rounded-xl bg-muted p-3 text-sm"
      data-testid="my-trade-outcome"
    >
      <div className="flex min-w-0 grow basis-24 flex-col">
        <dt className="text-muted-foreground">
          {t('result', { percent: trade.result_percent })}
          {trade.corrected && (
            <>
              {' · '}
              <span data-testid="my-trade-corrected">{t('corrected')}</span>
            </>
          )}
        </dt>
        <dd data-testid="my-trade-result">
          <ProfitLoss value={result} />
        </dd>
      </div>
      <div className="flex min-w-0 grow basis-24 flex-col">
        <dt className="text-muted-foreground">{t('feePaid')}</dt>
        <dd data-testid="my-trade-fee">
          <Amount value={parseUsdt(trade.fee ?? '0')} />
        </dd>
      </div>
      <div className="flex min-w-0 grow basis-24 flex-col">
        <dt className="text-muted-foreground">{t('returned')}</dt>
        <dd data-testid="my-trade-returned">
          <Amount value={parseUsdt(trade.returned)} />
        </dd>
      </div>
    </dl>
  );
}

/** Every trade the person joined, newest first, with the fee fixed when they joined. */
export async function MyTrades({ locale, trades }: { locale: Locale; trades: MyTrade[] }) {
  const t = await getTranslations({ locale, namespace: 'trades.mine' });

  return (
    <section aria-labelledby="mine-title" className="flex flex-col gap-3">
      <h2 id="mine-title" className="text-lg font-semibold">
        {t('title')}
      </h2>
      {trades.length === 0 ? (
        <p className="rounded-2xl bg-card p-4 text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-2xl bg-card px-4">
          {trades.map((trade) => (
            <li
              key={trade.participation_id}
              data-testid="my-trade"
              data-code={trade.code}
              className="flex flex-col gap-2 py-4"
            >
              <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
                <span
                  aria-hidden="true"
                  className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-primary"
                >
                  <CandlestickChart className="size-5" />
                </span>
                <div className="flex min-w-0 grow basis-32 flex-col">
                  <span className="font-semibold">
                    <bdi dir="ltr">{trade.instrument}</bdi>
                  </span>
                  <bdi dir="ltr" className="text-sm text-muted-foreground">
                    {trade.code}
                  </bdi>
                </div>
                <span data-testid="my-trade-amount" className="ms-auto shrink-0 font-semibold">
                  <Amount value={parseUsdt(trade.amount)} />
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <Tag>{t(`phases.${trade.phase as Phase}`)}</Tag>
                {trade.status === 'refunded' && <Tag>{t('refunded')}</Tag>}
                <span>{trade.source === 'auto' ? t('auto') : t('code')}</span>
                <span>{t('fee', { fee: parseUsdt(trade.fee_percent).toFixed() })}</span>
                <LocalTime iso={trade.joined_at} locale={locale} />
              </div>
              <TradeOutcome locale={locale} trade={trade} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
