import { Layers } from 'lucide-react';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import type { DemoWallet } from '@/components/demo/types';
import { buttonStyles } from '@/components/ui/button-styles';
import { EmptyState, Notice } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { screens, type Space } from '@/lib/navigation';
import { supabaseServer } from '@/lib/supabase/server';

import { DemoTrading } from './demo-trading';
import type {
  DemoInstrument,
  DemoOrder,
  DemoOrderRules,
  DemoPosition,
  DemoStats,
} from './demo-types';
import { MarketView } from './market-view';
import { OrderTicket } from './order-ticket';

/** No real positions exist yet: real execution comes with step 5b. */
async function OpenPositions({ locale, space }: { locale: Locale; space: Space }) {
  const t = await getTranslations({ locale, namespace: 'trading.positions' });
  return (
    <section aria-labelledby="positions-title" className="flex flex-col gap-3">
      <h2 id="positions-title" className="text-lg font-semibold">
        {t('title')}
      </h2>
      <EmptyState
        icon={Layers}
        title={t('emptyTitle')}
        text={t('emptyText')}
        action={
          <Link
            href={space === 'demo' ? screens.demoTrades : screens.realTrades}
            className={buttonStyles({ variant: 'secondary' })}
          >
            {t('toManager')}
          </Link>
        }
      />
    </section>
  );
}

/** Personal demo trading (redesign step 9b-1): read on the server, then the client panel. */
async function DemoMyTrading({ locale }: { locale: Locale }) {
  const t = await getTranslations({ locale });
  const supabase = await supabaseServer();
  // The wallet opens the demo account on the first visit, so it is read first.
  const wallet = await supabase.rpc('get_my_demo_wallet');
  const [instruments, positions, rules, orders, stats] = await Promise.all([
    supabase.rpc('get_demo_instruments'),
    supabase.rpc('get_my_demo_positions'),
    supabase.rpc('get_demo_order_rules'),
    supabase.rpc('get_my_demo_orders'),
    supabase.rpc('get_my_demo_stats'),
  ]);
  if (wallet.error?.code === 'PT503') return <Notice title={t('demo.wallet.notAvailable')} />;
  const closed = instruments.error?.code === 'PT503';
  const mine = wallet.data?.[0] as DemoWallet | undefined;
  if (!mine || wallet.error || positions.error || (instruments.error && !closed)) {
    return <Notice kind="error" title={t('trades.errors.loadFailed')} />;
  }
  // Pending orders and the figures are extras: if they cannot be read, the screen still trades.
  const orderRules = (rules.data?.[0] as DemoOrderRules | undefined) ?? { open: false, days: null };
  return (
    <DemoTrading
      instruments={(instruments.data ?? []) as DemoInstrument[]}
      positions={(positions.data ?? []) as DemoPosition[]}
      orders={orders.error ? [] : ((orders.data ?? []) as DemoOrder[])}
      orderRules={rules.error || orders.error ? { open: false, days: null } : orderRules}
      stats={stats.error ? null : ((stats.data?.[0] as DemoStats | undefined) ?? null)}
      available={mine.available}
      closed={closed}
    />
  );
}

/**
 * "My trading": the market, the order ticket and the open positions. In the demo space it
 * trades virtual money (step 9b-1). In the real space execution is not built: prices come
 * from the public feed and nothing is read from or written to an account.
 */
export async function MyTrading({ locale, space }: { locale: Locale; space: Space }) {
  const { trading, money } = await getMessages({ locale });
  if (space === 'demo') {
    return (
      <NextIntlClientProvider messages={{ trading, money }}>
        <DemoMyTrading locale={locale} />
      </NextIntlClientProvider>
    );
  }
  return (
    <NextIntlClientProvider messages={{ trading, money }}>
      <div className="flex rise-stagger flex-col gap-6">
        <MarketView />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <OrderTicket space={space} />
          <OpenPositions locale={locale} space={space} />
        </div>
      </div>
    </NextIntlClientProvider>
  );
}
