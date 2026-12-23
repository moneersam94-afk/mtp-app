import { getTranslations } from 'next-intl/server';

import { screenMetadata } from '@/components/shell/placeholder-screen';
import { ExternalWallet } from '@/components/wallet/external-wallet';
import { web3Enabled, walletConnectProject } from '@/lib/auth/web3-settings';
import { Notice } from '@/components/ui/display';
import {
  WalletActions,
  WalletGreeting,
  WalletRecent,
  WalletStats,
  WalletSummary,
  type Balances,
  type Stats,
} from '@/components/wallet/wallet-sections';
import { readMyProfile } from '@/lib/my-profile';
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

  const [balances, stats, history, week, trend, limits, profile] = await Promise.all([
    supabase.rpc('get_my_balances'),
    supabase.rpc('get_my_wallet_stats'),
    supabase.rpc(
      'get_my_wallet_history',
      historyArguments(
        { category: null, period: null, from: null, to: null, before: null },
        RECENT,
      ),
    ),
    // The card's extras: without them the card simply goes without.
    supabase.rpc('get_my_trade_result_this_week'),
    supabase.rpc('get_my_balance_trend', { p_days: 30 }),
    supabase.rpc('get_my_trading_limits'),
    readMyProfile(),
  ]);
  const external = web3Enabled() ? await supabase.rpc('get_my_web3_wallet') : null;
  const failed = balances.error || stats.error || history.error;

  return (
    <>
      <div className="flex flex-col gap-1">
        <WalletGreeting
          locale={locale}
          name={profile?.username ?? null}
          level={limits.data?.[0]?.level ?? null}
        />
        <h1 className="text-2xl font-semibold">{t('screens.wallet.title')}</h1>
      </div>
      {failed || !balances.data?.[0] || !stats.data?.[0] ? (
        <Notice kind="error" title={t('wallet.deposit.error')} />
      ) : (
        // Wide screens: the balance and its actions on one side, movements and stats on the other.
        <div data-wide className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start lg:gap-6">
          <div className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-24">
            <WalletSummary
              locale={locale}
              balances={balances.data[0] as Balances}
              weekResult={week.error ? null : week.data}
              trend={trend.error ? null : (trend.data ?? []).map((row) => row.total)}
            />
            <WalletActions locale={locale} />
            {external && !external.error && (
              <ExternalWallet
                address={external.data?.[0]?.address ?? null}
                projectId={walletConnectProject()}
              />
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            <WalletRecent locale={locale} rows={(history.data ?? []) as HistoryRow[]} />
            <WalletStats locale={locale} stats={stats.data[0] as Stats} />
          </div>
        </div>
      )}
    </>
  );
}
