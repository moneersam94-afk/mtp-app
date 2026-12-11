import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import { DemoReset } from '@/components/demo/demo-reset';
import {
  DemoHistory,
  DemoSummaryCard,
  DemoWalletLinks,
  DemoWalletSummary,
} from '@/components/demo/demo-wallet-sections';
import type { DemoMovement, DemoSummary, DemoWallet } from '@/components/demo/types';
import { screenMetadata } from '@/components/shell/placeholder-screen';
import { Notice } from '@/components/ui/display';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';

export const generateMetadata = screenMetadata('demoWallet');

const RECENT = 10;

// Virtual money only (redesign step 9a). Every number comes from the database as exact text.
export default async function Page({ params }: PageProps<'/[locale]/demo/wallet'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale });
  const supabase = await supabaseServer();
  const { language, money, demo } = await getMessages();

  // The wallet opens the account on the first visit, so it is read before the rest.
  const wallet = await supabase.rpc('get_my_demo_wallet');
  const [history, summary] = await Promise.all([
    supabase.rpc('get_my_demo_history', { p_limit: RECENT }),
    supabase.rpc('get_my_demo_summary'),
  ]);
  const mine = wallet.data?.[0] as DemoWallet | undefined;
  const closed = wallet.error?.code === 'PT503';

  return (
    <>
      <h1 className="text-2xl font-semibold">{t('screens.demoWallet.title')}</h1>
      {closed ? (
        <Notice title={t('demo.wallet.notAvailable')} />
      ) : wallet.error || history.error || summary.error || !mine ? (
        <Notice kind="error" title={t('demo.wallet.loadFailed')} />
      ) : (
        <>
          <DemoWalletSummary locale={locale} wallet={mine} />
          <DemoWalletLinks locale={locale} />
          {summary.data?.[0] && (
            <DemoSummaryCard locale={locale} summary={summary.data[0] as DemoSummary} />
          )}
          <NextIntlClientProvider messages={{ language, money, demo }}>
            <DemoReset
              startingBalance={mine.starting_balance}
              nextResetAt={mine.next_reset_at}
              allowed={new Date(mine.next_reset_at) <= new Date()}
            />
          </NextIntlClientProvider>
          <DemoHistory locale={locale} rows={(history.data ?? []) as DemoMovement[]} />
        </>
      )}
    </>
  );
}
