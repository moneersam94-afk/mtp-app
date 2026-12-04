import { getTranslations } from 'next-intl/server';

import { screenMetadata } from '@/components/shell/placeholder-screen';
import { buttonStyles } from '@/components/ui/button-styles';
import { Notice } from '@/components/ui/display';
import { DepositAddress } from '@/components/wallet/deposit-address';
import {
  WalletHistory,
  WalletStatement,
  WalletStats,
  WalletSummary,
  type Balances,
  type Stats,
} from '@/components/wallet/wallet-sections';
import { Link } from '@/i18n/navigation';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';
import { historyArguments, readHistoryFilter, type HistoryRow } from '@/lib/wallet/history';

export const generateMetadata = screenMetadata('wallet');

const PAGE_SIZE = 50;

// Every number on this screen comes from the database as exact text (task 1.4).
export default async function Page({ params, searchParams }: PageProps<'/[locale]/real/wallet'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale });
  const filter = readHistoryFilter(await searchParams);
  const supabase = await supabaseServer();

  // One row more than shown tells whether there is a next page.
  const [balances, stats, history] = await Promise.all([
    supabase.rpc('get_my_balances'),
    supabase.rpc('get_my_wallet_stats'),
    supabase.rpc('get_my_wallet_history', historyArguments(filter, PAGE_SIZE + 1)),
  ]);
  const rows = (history.data ?? []) as HistoryRow[];
  const failed = balances.error || stats.error || history.error;

  return (
    <>
      <h1 className="text-xl font-semibold">{t('screens.wallet.title')}</h1>
      {failed || !balances.data?.[0] || !stats.data?.[0] ? (
        <Notice kind="error" title={t('wallet.deposit.error')} />
      ) : (
        <>
          <WalletSummary locale={locale} balances={balances.data[0] as Balances} />
          <div>
            <Link href="/real/wallet/withdraw" className={buttonStyles({ variant: 'secondary' })}>
              {t('wallet.withdrawLink')}
            </Link>
          </div>
          <DepositAddress locale={locale} />
          <WalletStats locale={locale} stats={stats.data[0] as Stats} />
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
