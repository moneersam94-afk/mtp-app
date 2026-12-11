import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import { screenMetadata } from '@/components/shell/placeholder-screen';
import { TradingHeader } from '@/components/shell/trading-header';
import { AutoParticipationForm } from '@/components/trades/auto-participation-form';
import { TradeBoard } from '@/components/trades/trade-board';
import { LimitsSummary, MyTrades } from '@/components/trades/trade-sections';
import type { AutoSettings, MyTrade, TradeCard, TradingLimits } from '@/components/trades/types';
import { buttonStyles } from '@/components/ui/button-styles';
import { Notice } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import { parseUsdt } from '@/lib/money';
import { screens } from '@/lib/navigation';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';

export const generateMetadata = screenMetadata('realTrades');

// Every amount and limit on this screen comes from the database (task 1.6).
export default async function Page({ params }: PageProps<'/[locale]/real/trades'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale });
  const supabase = await supabaseServer();
  const { language, money, auth, trades, demo } = await getMessages();

  const [limits, cards, mine, auto, instruments, suspension] = await Promise.all([
    supabase.rpc('get_my_trading_limits'),
    supabase.rpc('get_trade_cards'),
    supabase.rpc('get_my_trades'),
    supabase.rpc('get_my_auto_participation'),
    supabase.rpc('get_instruments'),
    supabase.rpc('get_my_suspension'),
  ]);
  const failed =
    limits.error ||
    cards.error ||
    mine.error ||
    auto.error ||
    instruments.error ||
    suspension.error;
  const myLimits = limits.data?.[0] as TradingLimits | undefined;
  // A suspension (task 1.9b) stops new trades only; the reason stays with the admin.
  const suspended = suspension.data?.[0]?.suspended ? suspension.data[0] : null;

  return (
    <>
      <TradingHeader locale={locale} space="real" current="realTrades" />
      {failed || !myLimits ? (
        <Notice kind="error" title={t('trades.errors.loadFailed')} />
      ) : (
        <NextIntlClientProvider messages={{ language, money, auth, trades, demo }}>
          {myLimits.kill_switch ? (
            <Notice kind="error" title={t('trades.status.pausedTitle')}>
              {t('trades.status.pausedText')}
            </Notice>
          ) : (
            !myLimits.trades_open && (
              <Notice title={t('trades.status.closedTitle')}>
                {t('trades.status.closedText')}
              </Notice>
            )
          )}
          {suspended && (
            <Notice kind="error" title={t('trades.status.suspendedTitle')}>
              <p>{t('trades.status.suspendedText')}</p>
              {suspended.ends_at && (
                <p data-testid="suspended-until">
                  {t('trades.status.suspendedUntil')}{' '}
                  <LocalTime iso={suspended.ends_at} locale={locale} />
                </p>
              )}
            </Notice>
          )}
          {parseUsdt(myLimits.available).isZero() && (
            <Notice title={t('trades.status.noBalanceTitle')}>
              <p>{t('trades.status.noBalanceText')}</p>
              <Link
                href={screens.wallet}
                className={buttonStyles({ variant: 'secondary', className: 'mt-2' })}
              >
                {t('trades.status.toWallet')}
              </Link>
            </Notice>
          )}
          <LimitsSummary locale={locale} limits={myLimits} />
          <TradeBoard
            cards={(cards.data ?? []) as TradeCard[]}
            limits={suspended ? { ...myLimits, trades_open: false } : myLimits}
          />
          <MyTrades locale={locale} trades={(mine.data ?? []) as MyTrade[]} />
          <AutoParticipationForm
            settings={(auto.data?.[0] as AutoSettings | undefined) ?? null}
            instruments={(instruments.data ?? [])
              .filter((instrument) => instrument.is_enabled)
              .map((instrument) => instrument.key)}
          />
        </NextIntlClientProvider>
      )}
    </>
  );
}
