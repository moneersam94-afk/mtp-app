'use client';

import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { CodeField, SelectField } from '@/components/ui/field';
import type { HouseTicketProps } from '@/lib/house';
import { cn } from '@/lib/utils';

import { previewHouseTicket, type TicketFields, type TicketPreview } from './house-ticket-math';

const initialFields: TicketFields = {
  side: 'buy',
  type: 'market',
  margin: '',
  leverage: '',
  level: '',
  stopLoss: '',
  takeProfit: '',
  deviation: '',
};

function Figure({ label, value, suffix }: { label: string; value: string; suffix?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 wrap-anywhere">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="font-semibold tabular-nums">
        <bdi dir="auto">
          {value}
          {suffix && ` ${suffix}`}
        </bdi>
      </dd>
    </div>
  );
}

export function HouseTicket({ market, available, busy, run }: HouseTicketProps) {
  const t = useTranslations('trading.house.ticket');
  const [fields, setFields] = useState<TicketFields>(initialFields);
  const [tried, setTried] = useState(false);
  const [review, setReview] = useState<(TicketPreview & { terms: string }) | null>(null);
  const submitting = useRef(false);
  const preview = previewHouseTicket(market, available, fields);
  const issue = 'issue' in preview ? preview : null;
  const unavailable =
    !market.quote || !market.enabled || (market.reason !== null && market.reason !== 'reduce_only');
  const terms = JSON.stringify([
    market.symbol,
    market.max_leverage,
    market.min_margin,
    market.max_margin,
    market.spread_percent,
    market.stop_out_percent,
    market.max_deviation_percent,
    market.pending_order_days,
  ]);
  const reviewNeedsUpdate = review !== null && review.terms !== terms;

  function change<K extends keyof TicketFields>(field: K, value: TicketFields[K]) {
    setFields((previous) => ({ ...previous, [field]: value }));
  }

  const fieldError = (name: keyof TicketFields) =>
    tried && review === null && issue?.field === name ? { error: t(`errors.${issue.issue}`) } : {};

  function reviewOrder(event: FormEvent) {
    event.preventDefault();
    if (busy || review || unavailable) return;
    setTried(true);
    if ('issue' in preview) return;
    setReview({ ...preview, terms });
  }

  async function confirm() {
    if (
      busy ||
      submitting.current ||
      !review ||
      unavailable ||
      reviewNeedsUpdate ||
      review.action.symbol !== market.symbol
    )
      return;
    submitting.current = true;
    try {
      // The reference quote is the price displayed on the confirmation, even if polling
      // updates the market before the person confirms. The server checks deviation from it.
      const success = await run({ ...review.action, requestId: crypto.randomUUID() });
      if (success) {
        setFields((previous) => ({
          ...previous,
          margin: '',
          level: '',
          stopLoss: '',
          takeProfit: '',
        }));
        setTried(false);
      }
    } finally {
      // A failed response may be ambiguous. The shared execution controller owns retries
      // using the same UUID and blocks fresh requests until that ambiguity is resolved.
      submitting.current = false;
      setReview(null);
    }
  }

  const pending = fields.type !== 'market';
  return (
    <section
      aria-labelledby="house-ticket-title"
      className="flex flex-col gap-3"
      data-testid="house-ticket"
    >
      <h2 id="house-ticket-title" className="text-lg font-semibold">
        {t('title')}
      </h2>
      <form
        className="flex flex-col gap-4 rounded-2xl bg-card p-4"
        noValidate
        onSubmit={reviewOrder}
      >
        <fieldset
          className="flex min-w-0 flex-col gap-4"
          disabled={busy || review !== null || unavailable}
        >
          <div
            role="group"
            aria-label={t('side')}
            className="flex flex-wrap rounded-xl bg-muted p-1"
          >
            {(['buy', 'sell'] as const).map((side) => {
              const Icon = side === 'buy' ? ArrowUpRight : ArrowDownRight;
              return (
                <button
                  key={side}
                  type="button"
                  aria-pressed={fields.side === side}
                  onClick={() => change('side', side)}
                  className={cn(
                    'flex min-h-touch flex-auto pressable items-center justify-center gap-1.5 rounded-lg px-3 font-semibold disabled:opacity-50',
                    fields.side === side
                      ? cn('bg-card shadow-floating', side === 'buy' ? 'text-profit' : 'text-loss')
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Icon aria-hidden="true" className="size-5 shrink-0" />
                  {t(side)}
                </button>
              );
            })}
          </div>
          <SelectField
            label={t('type')}
            value={fields.type}
            onChange={(event) => change('type', event.target.value as TicketFields['type'])}
          >
            {(['market', 'limit', 'stop'] as const).map((type) => (
              <option key={type} value={type}>
                {t(type)}
              </option>
            ))}
          </SelectField>
          <CodeField
            label={t('margin')}
            inputMode="decimal"
            value={fields.margin}
            {...(market.min_margin !== null &&
              market.max_margin !== null && {
                hint: t('marginHint', {
                  min: market.min_margin,
                  max: market.max_margin,
                  available,
                }),
              })}
            {...fieldError('margin')}
            onChange={(event) => change('margin', event.target.value)}
          />
          <CodeField
            label={t('leverage')}
            inputMode="numeric"
            value={fields.leverage}
            {...(market.max_leverage !== null && {
              hint: t('leverageHint', { max: market.max_leverage }),
            })}
            {...fieldError('leverage')}
            onChange={(event) => change('leverage', event.target.value)}
          />
          {pending && (
            <CodeField
              label={t('level')}
              inputMode="decimal"
              value={fields.level}
              hint={t('levelHint')}
              {...fieldError('level')}
              onChange={(event) => change('level', event.target.value)}
            />
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <CodeField
              label={t('stopLoss')}
              inputMode="decimal"
              value={fields.stopLoss}
              hint={t('optional')}
              {...fieldError('stopLoss')}
              onChange={(event) => change('stopLoss', event.target.value)}
            />
            <CodeField
              label={t('takeProfit')}
              inputMode="decimal"
              value={fields.takeProfit}
              hint={t('optional')}
              {...fieldError('takeProfit')}
              onChange={(event) => change('takeProfit', event.target.value)}
            />
          </div>
          {!pending && (
            <CodeField
              label={t('deviation')}
              inputMode="decimal"
              value={fields.deviation}
              hint={
                market.max_deviation_percent === null
                  ? t('deviationUnlimited')
                  : t('deviationDefault', { percent: market.max_deviation_percent })
              }
              {...fieldError('deviation')}
              onChange={(event) => change('deviation', event.target.value)}
            />
          )}
          {pending && (
            <p className="text-sm text-muted-foreground">
              {market.pending_order_days === null
                ? t('untilCancelled')
                : t('expiresAfter', { days: market.pending_order_days })}
            </p>
          )}
        </fieldset>
        {unavailable && <Notice title={t('errors.unavailable')} />}
        {!unavailable && tried && issue && !issue.field && (
          <Notice kind="error" title={t(`errors.${issue.issue}`)} />
        )}
        {review ? (
          <section
            aria-labelledby="house-review-title"
            className="flex flex-col gap-3 rounded-xl border border-border p-3"
            data-testid="house-ticket-review"
          >
            <h3 id="house-review-title" className="font-semibold">
              {t('reviewTitle')}
            </h3>
            <p className="text-sm text-muted-foreground">
              {review.action.action === 'open' ? t('marketEstimate') : t('pendingEstimate')}
            </p>
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Figure label={t('entry')} value={review.entry} suffix="USDT" />
              <Figure
                label={t('size')}
                value={review.size}
                suffix={market.symbol.slice(0, market.symbol.indexOf('/'))}
              />
              <Figure label={t('maxLoss')} value={review.maxLoss} suffix="USDT" />
              <Figure label={t('stopOut')} value={review.stopOut} suffix="USDT" />
              <Figure label={t('spreadCost')} value={review.spreadCost} suffix="USDT" />
              {review.action.action === 'open' && (
                <Figure
                  label={t('deviation')}
                  value={review.deviation === null ? t('none') : `${review.deviation}%`}
                />
              )}
            </dl>
            <p className="text-sm text-muted-foreground">{t('spreadOnly')}</p>
            {reviewNeedsUpdate && <Notice title={t('termsChanged')} />}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                className="grow"
                disabled={busy}
                onClick={() => setReview(null)}
              >
                {t('edit')}
              </Button>
              <Button
                className="grow"
                busy={busy}
                disabled={unavailable || reviewNeedsUpdate}
                onClick={confirm}
                data-testid="house-ticket-confirm"
              >
                {review.action.action === 'order'
                  ? t('confirmOrder')
                  : t(review.action.side === 'buy' ? 'confirmBuy' : 'confirmSell')}
              </Button>
            </div>
          </section>
        ) : (
          <Button
            type="submit"
            size="large"
            disabled={unavailable || busy}
            data-testid="house-ticket-submit"
          >
            {t('review')}
          </Button>
        )}
      </form>
    </section>
  );
}
