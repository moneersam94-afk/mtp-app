import { Layers } from 'lucide-react';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import { buttonStyles } from '@/components/ui/button-styles';
import { EmptyState } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { screens, type Space } from '@/lib/navigation';

import { MarketView } from './market-view';
import { OrderTicket } from './order-ticket';

/** No positions exist yet: execution comes with step 5b (real) and step 9 (demo). */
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

/**
 * "My trading": the market, the order ticket and the open positions. The same screen in
 * both spaces, with no data from either: prices come from the public feed and nothing is
 * read from or written to an account.
 */
export async function MyTrading({ locale, space }: { locale: Locale; space: Space }) {
  const { trading, money } = await getMessages({ locale });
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
