import { getTranslations } from 'next-intl/server';

import { Amount, ProfitLoss } from '@/components/ui/amount';
import { Tag } from '@/components/ui/display';
import { Row } from '@/components/ui/list';
import { LocalTime } from '@/components/wallet/local-time';
import type { Locale } from '@/i18n/routing';
import { parseUsdt, subtractUsdt } from '@/lib/money';

import type { MyTrade, TradingLimits } from './types';

type Level = 'bronze' | 'silver' | 'gold' | 'platinum' | 'diamond';
type Phase = 'scheduled' | 'accepting' | 'entry_closed' | 'executed' | 'closed' | 'cancelled';

/** The level, this week's trades, the fee and the per-trade limit, as joining would use them. */
export async function LimitsSummary({ locale, limits }: { locale: Locale; limits: TradingLimits }) {
  const t = await getTranslations({ locale, namespace: 'trades.limits' });
  const total = limits.weekly_trades;
  const left = total === null ? null : Math.max(0, total - limits.used_this_week);

  return (
    <section aria-labelledby="limits-title" className="flex flex-col gap-2">
      <h2 id="limits-title" className="text-lg font-semibold">
        {t('title')}
      </h2>
      <div className="divide-y rounded-xl bg-card px-4">
        <Row label={t('level')}>
          <span data-testid="limits-level">{t(`levels.${limits.level as Level}`)}</span>
        </Row>
        <Row
          label={left === null ? t('unlimited') : t('tradesLeft', { left, total: total ?? 0 })}
          note={t('quotaReset')}
        >
          <span data-testid="limits-left" className="tabular-nums">
            {left === null ? '∞' : `${left}/${total}`}
          </span>
        </Row>
        <Row label={t('fee')} note={t('feeNote')}>
          <bdi className="tabular-nums" data-testid="limits-fee">
            {`${limits.performance_fee}%`}
          </bdi>
        </Row>
        <Row label={t('levelCap')}>
          {limits.level_trade_cap === null ? (
            t('noLevelCap')
          ) : (
            <Amount value={parseUsdt(limits.level_trade_cap)} precision="short" />
          )}
        </Row>
        <Row label={t('available')}>
          <Amount value={parseUsdt(limits.available)} precision="short" />
        </Row>
      </div>
    </section>
  );
}

/** A closed trade's outcome for the person: the result, the fee and what came back. */
async function TradeOutcome({ locale, trade }: { locale: Locale; trade: MyTrade }) {
  const t = await getTranslations({ locale, namespace: 'trades.mine' });
  if (trade.result_percent === null || trade.returned === null) return null;
  const result = subtractUsdt(parseUsdt(trade.profit ?? '0'), parseUsdt(trade.loss ?? '0'));

  return (
    <dl className="grid grid-cols-3 gap-2 text-sm" data-testid="my-trade-outcome">
      <div className="flex flex-col">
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
      <div className="flex flex-col">
        <dt className="text-muted-foreground">{t('feePaid')}</dt>
        <dd data-testid="my-trade-fee">
          <Amount value={parseUsdt(trade.fee ?? '0')} />
        </dd>
      </div>
      <div className="flex flex-col">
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
        <p className="text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-xl bg-card px-4">
          {trades.map((trade) => (
            <li
              key={trade.participation_id}
              data-testid="my-trade"
              data-code={trade.code}
              className="flex flex-col gap-1 py-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">
                  <bdi dir="ltr">{trade.instrument}</bdi>{' '}
                  <bdi dir="ltr" className="text-muted-foreground">
                    {trade.code}
                  </bdi>
                </span>
                <span data-testid="my-trade-amount">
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
