'use client';

import { Layers } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import { Disclosure, EmptyState, Tag } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import type { Locale } from '@/i18n/routing';
import type {
  Controls,
  HouseBookProps,
  HouseClose,
  HouseOrder,
  HousePosition,
  Quote,
} from '@/lib/house';

import { CancelOrder, ClosePosition, PositionLevels } from './house-book-actions';
import { positionEstimate } from './house-book-math';
import { BookDetail, BookMoney, BookPrice, DisputeLink, TradeSide } from './house-book-parts';

function TradeTitle({ trade }: { trade: HousePosition | HouseOrder }) {
  const t = useTranslations('trading.house.book');
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <bdi dir="ltr" className="font-semibold">
        {trade.symbol}
      </bdi>
      <TradeSide side={trade.side} />
      <span className="text-sm text-muted-foreground">
        {t('leverageValue', { leverage: trade.leverage })}
      </span>
      <span className="ms-auto text-sm text-muted-foreground">
        {t('order_type' in trade ? 'orderNumber' : 'positionNumber', { id: String(trade.id) })}
      </span>
    </div>
  );
}

function OpenPosition({
  position,
  quote,
  busy,
  run,
}: Controls & { position: HousePosition; quote: Quote | null }) {
  const t = useTranslations('trading.house.book');
  const locale = useLocale() as Locale;
  const estimate = positionEstimate(position, quote);
  return (
    <li
      className="flex min-w-0 flex-col gap-4 rounded-2xl bg-card p-4"
      data-testid="house-position"
    >
      <TradeTitle trade={position} />
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <BookDetail term={t('remainingMargin')}>
          <BookMoney value={position.margin} />
        </BookDetail>
        <BookDetail term={t('size')}>
          <BookPrice value={position.size} />
        </BookDetail>
        <BookDetail term={t('entryPrice')}>
          <BookPrice value={position.entry_price} />
        </BookDetail>
        <BookDetail term={t('estimatedClosePrice')}>
          {estimate ? <BookPrice value={estimate.price} /> : t('unavailable')}
        </BookDetail>
        <BookDetail term={t('unrealized')}>
          {estimate?.pnl != null ? <BookMoney value={estimate.pnl} signed /> : t('unavailable')}
        </BookDetail>
        <BookDetail term={t('spread')}>
          <BookPrice value={position.spread_percent} />%
        </BookDetail>
        <BookDetail term={t('stopLoss')}>
          <BookPrice value={position.stop_loss} />
        </BookDetail>
        <BookDetail term={t('takeProfit')}>
          <BookPrice value={position.take_profit} />
        </BookDetail>
        <BookDetail term={t('stopOut')}>
          <BookPrice value={position.stop_out_price} />
        </BookDetail>
      </dl>
      <p className="text-sm text-muted-foreground">
        {quote ? (
          <>
            {t('estimatedAt')} <LocalTime iso={quote.at} locale={locale} />
          </>
        ) : (
          t('quoteUnavailable')
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <ClosePosition position={position} quote={quote} busy={busy} run={run} />
        <PositionLevels position={position} busy={busy} run={run} />
        <DisputeLink position={position.id} />
      </div>
    </li>
  );
}

function OrderCard({ order, busy, run }: Controls & { order: HouseOrder }) {
  const t = useTranslations('trading.house.book');
  const locale = useLocale() as Locale;
  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-2xl bg-card p-4" data-testid="house-order">
      <TradeTitle trade={order} />
      <div className="flex flex-wrap items-center gap-2">
        <Tag>{t(`orderTypes.${order.order_type}`)}</Tag>
        <Tag>{t(`orderStatus.${order.status}`)}</Tag>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <BookDetail term={t('orderMargin')}>
          <BookMoney value={order.margin} />
        </BookDetail>
        <BookDetail term={t('orderLevel')}>
          <BookPrice value={order.level} />
        </BookDetail>
        <BookDetail term={t('spread')}>
          <BookPrice value={order.spread_percent} />%
        </BookDetail>
        <BookDetail term={t('stopLoss')}>
          <BookPrice value={order.stop_loss} />
        </BookDetail>
        <BookDetail term={t('takeProfit')}>
          <BookPrice value={order.take_profit} />
        </BookDetail>
        <BookDetail term={t('placedAt')}>
          <LocalTime iso={order.placed_at} locale={locale} />
        </BookDetail>
        {order.status === 'pending' ? (
          <BookDetail term={t('expiresAt')}>
            {order.expires_at ? (
              <LocalTime iso={order.expires_at} locale={locale} />
            ) : (
              t('untilCancelled')
            )}
          </BookDetail>
        ) : (
          order.ended_at && (
            <BookDetail term={t('endedAt')}>
              <LocalTime iso={order.ended_at} locale={locale} />
            </BookDetail>
          )
        )}
      </dl>
      {order.status === 'pending' && (
        <div className="flex flex-wrap items-center gap-2">
          <CancelOrder order={order} busy={busy} run={run} />
        </div>
      )}
    </li>
  );
}

function Correction({ correction }: { correction: NonNullable<HouseClose['correction']> }) {
  const t = useTranslations('trading.house.book');
  const locale = useLocale() as Locale;
  return (
    <div className="mt-2 flex flex-col gap-3 rounded-xl border p-3" data-testid="house-correction">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold">{t('correction.title')}</p>
        <span className="text-sm text-muted-foreground">
          <LocalTime iso={correction.created_at} locale={locale} />
        </span>
      </div>
      <dl className="grid grid-cols-2 gap-3">
        <BookDetail term={t('correction.newPnl')}>
          <BookMoney value={correction.new_pnl} signed />
        </BookDetail>
        <BookDetail term={t('correction.difference')}>
          <BookMoney value={correction.difference} signed />
        </BookDetail>
        <BookDetail term={t('correction.moved')}>
          <BookMoney value={correction.moved} />
        </BookDetail>
        <BookDetail term={t('correction.houseBears')}>
          <BookMoney value={correction.house_bears} />
        </BookDetail>
      </dl>
      <dl>
        <BookDetail term={t('correction.reason')}>
          <span className="whitespace-pre-wrap" dir="auto">
            {correction.reason}
          </span>
        </BookDetail>
      </dl>
      <Disclosure summary={t('correction.evidence')}>
        <p dir="auto" className="text-sm wrap-anywhere whitespace-pre-wrap">
          {correction.evidence}
        </p>
      </Disclosure>
    </div>
  );
}

function CloseRecord({ close }: { close: HouseClose }) {
  const t = useTranslations('trading.house.book');
  const locale = useLocale() as Locale;
  return (
    <li className="flex flex-col gap-3 border-t pt-3" data-testid="house-close-record">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Tag>{t(`closeReasons.${close.reason}`)}</Tag>
        <span className="text-sm text-muted-foreground">
          <LocalTime iso={close.created_at} locale={locale} />
        </span>
      </div>
      <dl className="grid grid-cols-2 gap-3">
        <BookDetail term={t('closedMargin')}>
          <BookMoney value={close.margin} />
        </BookDetail>
        <BookDetail term={t('closedSize')}>
          <BookPrice value={close.size} />
        </BookDetail>
        <BookDetail term={t('closePrice')}>
          <BookPrice value={close.price} />
        </BookDetail>
        <BookDetail term={t('bookedPnl')}>
          <BookMoney value={close.pnl} signed />
        </BookDetail>
      </dl>
      {close.correction && <Correction correction={close.correction} />}
    </li>
  );
}

function HistoryPosition({ position }: { position: HousePosition }) {
  const t = useTranslations('trading.house.book');
  const locale = useLocale() as Locale;
  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-2xl bg-card p-4">
      <TradeTitle trade={position} />
      <div>
        <Tag>{t(position.status === 'closed' ? 'closed' : 'stillOpen')}</Tag>
      </div>
      <dl className="grid grid-cols-2 gap-3">
        <BookDetail term={t('initialMargin')}>
          <BookMoney value={position.initial_margin} />
        </BookDetail>
        <BookDetail term={t('entryPrice')}>
          <BookPrice value={position.entry_price} />
        </BookDetail>
        <BookDetail term={t('openedAt')}>
          <LocalTime iso={position.opened_at} locale={locale} />
        </BookDetail>
        {position.closed_at && (
          <BookDetail term={t('closedAt')}>
            <LocalTime iso={position.closed_at} locale={locale} />
          </BookDetail>
        )}
      </dl>
      <h3 className="font-semibold">{t('closeRecords')}</h3>
      <ul className="flex flex-col gap-3">
        {position.closes.map((close) => (
          <CloseRecord key={close.id} close={close} />
        ))}
      </ul>
      <div className="flex flex-wrap items-center">
        <DisputeLink position={position.id} />
      </div>
    </li>
  );
}

export function HouseBook({ markets, positions, orders, busy, run }: HouseBookProps) {
  const t = useTranslations('trading.house.book');
  const open = positions.filter((position) => position.status === 'open');
  const pending = orders.filter((order) => order.status === 'pending');
  const history = positions.filter((position) => position.closes.length > 0);
  const finishedOrders = orders.filter((order) => order.status !== 'pending');
  return (
    <div className="flex min-w-0 flex-col gap-6" data-testid="house-book">
      <section aria-labelledby="house-positions-title" className="flex flex-col gap-3">
        <h2 id="house-positions-title" className="text-lg font-semibold">
          {t('positions')}
        </h2>
        {open.length > 0 ? (
          <ul className="flex flex-col gap-3">
            {open.map((position) => (
              <OpenPosition
                key={position.id}
                position={position}
                quote={markets.find((market) => market.symbol === position.symbol)?.quote ?? null}
                busy={busy}
                run={run}
              />
            ))}
          </ul>
        ) : (
          <EmptyState icon={Layers} title={t('noPositions')} text={t('noPositionsText')} />
        )}
      </section>
      <section aria-labelledby="house-orders-title" className="flex flex-col gap-3">
        <h2 id="house-orders-title" className="text-lg font-semibold">
          {t('orders')}
        </h2>
        {pending.length > 0 ? (
          <ul className="flex flex-col gap-3">
            {pending.map((order) => (
              <OrderCard key={order.id} order={order} busy={busy} run={run} />
            ))}
          </ul>
        ) : (
          <p className="rounded-xl bg-card p-4 text-muted-foreground">{t('noOrders')}</p>
        )}
      </section>
      <section aria-labelledby="house-history-title" className="flex flex-col gap-3">
        <h2 id="house-history-title" className="text-lg font-semibold">
          {t('history')}
        </h2>
        {history.length > 0 || finishedOrders.length > 0 ? (
          <>
            {history.length > 0 && (
              <ul className="flex flex-col gap-3">
                {history.map((position) => (
                  <HistoryPosition key={position.id} position={position} />
                ))}
              </ul>
            )}
            {finishedOrders.length > 0 && (
              <>
                <h3 className="font-semibold">{t('finishedOrders')}</h3>
                <ul className="flex flex-col gap-3">
                  {finishedOrders.map((order) => (
                    <OrderCard key={order.id} order={order} busy={busy} run={run} />
                  ))}
                </ul>
              </>
            )}
          </>
        ) : (
          <p className="rounded-xl bg-card p-4 text-muted-foreground">{t('noHistory')}</p>
        )}
      </section>
    </div>
  );
}
