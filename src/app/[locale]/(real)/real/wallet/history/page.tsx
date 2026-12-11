import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { Notice } from '@/components/ui/display';
import { WalletHistory, WalletStatement } from '@/components/wallet/wallet-sections';
import { WalletSubHeader } from '@/components/wallet/wallet-sub-header';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';
import { historyArguments, readHistoryFilter, type HistoryRow } from '@/lib/wallet/history';

type Props = PageProps<'/[locale]/real/wallet/history'>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'wallet' });
  return { title: t('history.title') };
}

const PAGE_SIZE = 50;

/** Every movement with its filter, and the statement for the period chosen (task 1.4). */
export default async function HistoryPage({ params, searchParams }: Props) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'wallet' });
  const filter = readHistoryFilter(await searchParams);
  // One row more than shown tells whether there is a next page.
  const { data, error } = await (
    await supabaseServer()
  ).rpc('get_my_wallet_history', historyArguments(filter, PAGE_SIZE + 1));
  const rows = (data ?? []) as HistoryRow[];

  return (
    <>
      <WalletSubHeader locale={locale} title={t('history.title')} id="history-title" />
      {error ? (
        <Notice kind="error" title={t('deposit.error')} />
      ) : (
        <>
          <WalletHistory
            locale={locale}
            rows={rows.slice(0, PAGE_SIZE)}
            filter={filter}
            hasMore={rows.length > PAGE_SIZE}
          />
          <WalletStatement locale={locale} filter={filter} />
        </>
      )}
    </>
  );
}
