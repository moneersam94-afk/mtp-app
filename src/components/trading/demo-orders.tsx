'use client';

import { Clock } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import { useRouter } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { Detail, Money, Price, refusalOf, SideTag } from './demo-parts';
import type { DemoOrder, DemoTradingError } from './demo-types';

/** Cancels one pending order; its margin goes back to the free balance. */
function CancelOrder({ order }: { order: DemoOrder }) {
  const t = useTranslations('trading');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<DemoTradingError | null>(null);

  async function cancel() {
    setBusy(true);
    setError(null);
    const { error: refused } = await supabaseBrowser().rpc('cancel_my_demo_order', {
      p_order: order.id,
    });
    setBusy(false);
    if (refused) {
      setError(refusalOf(refused));
      return;
    }
    router.refresh();
  }

  return (
    <div className="flex flex-col items-start gap-2">
      {error && <Notice kind="error" title={t(`demo.errors.${error}`)} />}
      <Button variant="secondary" busy={busy} onClick={cancel} data-testid="order-cancel">
        {t('orders.cancel')}
      </Button>
    </div>
  );
}

/**
 * The person's pending demo orders (redesign step 9b-2). Each holds its margin until it
 * fills, is cancelled or expires; the engine checks them every minute.
 */
export function DemoOrders({ orders }: { orders: DemoOrder[] }) {
  const t = useTranslations('trading.orders');
  const locale = useLocale() as Locale;
  const pending = orders.filter((order) => order.status === 'pending');
  if (pending.length === 0) return null;

  return (
    <section aria-labelledby="orders-title" className="flex flex-col gap-3">
      <h2 id="orders-title" className="text-lg font-semibold">
        {t('title')}
      </h2>
      <ul className="flex flex-col gap-3" data-testid="demo-orders">
        {pending.map((order) => (
          <li key={order.id} className="flex flex-col gap-3 rounded-2xl bg-card p-4">
            <div className="flex flex-wrap items-center gap-2">
              <bdi dir="ltr" className="font-semibold">
                {order.symbol}
              </bdi>
              <SideTag side={order.side} />
              <span className="text-sm text-muted-foreground">
                {t(`types.${order.order_type}`)}
                {' · '}
                {t('leverage', { leverage: order.leverage })}
              </span>
            </div>
            <dl className="grid grid-cols-2 gap-3">
              <Detail term={t('level')}>
                <Price value={order.level} />
              </Detail>
              <Detail term={t('margin')}>
                <Money value={order.margin} /> USDT
              </Detail>
              <Detail term={t('stopLoss')}>
                {order.stop_loss === null ? t('none') : <Price value={order.stop_loss} />}
              </Detail>
              <Detail term={t('takeProfit')}>
                {order.take_profit === null ? t('none') : <Price value={order.take_profit} />}
              </Detail>
            </dl>
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <Clock aria-hidden="true" className="size-4 shrink-0" />
              {order.expires_at === null ? (
                t('untilCancelled')
              ) : (
                <span>
                  {t('expires')} <LocalTime iso={order.expires_at} locale={locale} />
                </span>
              )}
            </p>
            <CancelOrder order={order} />
          </li>
        ))}
      </ul>
    </section>
  );
}
