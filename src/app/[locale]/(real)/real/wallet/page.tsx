import { getTranslations } from 'next-intl/server';

import { screenMetadata } from '@/components/shell/placeholder-screen';
import { ExternalWallet } from '@/components/wallet/external-wallet';
import { web3Enabled, walletConnectProject } from '@/lib/auth/web3-settings';
import { Notice } from '@/components/ui/display';
import {
  WalletActions,
  WalletRecent,
  WalletStats,
  WalletSummary,
  type Balances,
  type Stats,
} from '@/components/wallet/wallet-sections';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';
import { historyArguments, type HistoryRow } from '@/lib/wallet/history';

export const generateMetadata = screenMetadata('wallet');

const RECENT = 5;

// Every number on this screen comes from the database as exact text (task 1.4).
export default async function Page({ params }: PageProps<'/[locale]/real/wallet'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale });
  const supabase = await supabaseServer();

  const [balances, stats, history] = await Promise.all([
    supabase.rpc('get_my_balances'),
    supabase.rpc('get_my_wallet_stats'),
    supabase.rpc(
      'get_my_wallet_history',
      historyArguments(
        { category: null, period: null, from: null, to: null, before: null },
        RECENT,
      ),
    ),
  ]);
  const external = web3Enabled() ? await supabase.rpc('get_my_web3_wallet') : null;
  const failed = balances.error || stats.error || history.error;

  return (
    <>
      <h1 className="text-2xl font-semibold">{t('screens.wallet.title')}</h1>
      {failed || !balances.data?.[0] || !stats.data?.[0] ? (
        <Notice kind="error" title={t('wallet.deposit.error')} />
      ) : (
        <>
          <WalletSummary
            locale={locale}
            balances={balances.data[0] as Balances}
            monthResult={(stats.data[0] as Stats).trade_result_this_month}
          />
          <WalletActions locale={locale} />
          {external && !external.error && (
            <ExternalWallet
              address={external.data?.[0]?.address ?? null}
              projectId={walletConnectProject()}
            />
          )}
          <WalletRecent locale={locale} rows={(history.data ?? []) as HistoryRow[]} />
          <WalletStats locale={locale} stats={stats.data[0] as Stats} />
        </>
      )}
    </>
  );
}
