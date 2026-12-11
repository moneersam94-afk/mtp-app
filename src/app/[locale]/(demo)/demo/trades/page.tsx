import { Ticket } from 'lucide-react';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import { DemoTradeBoard } from '@/components/demo/demo-trade-board';
import type { DemoSummary, DemoTradeCard, DemoWallet } from '@/components/demo/types';
import { screenMetadata } from '@/components/shell/placeholder-screen';
import { TradingHeader } from '@/components/shell/trading-header';
import { AutoParticipationForm } from '@/components/trades/auto-participation-form';
import { MyTrades } from '@/components/trades/trade-sections';
import type { AutoSettings, MyTrade } from '@/components/trades/types';
import { Notice } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import { parseUsdt } from '@/lib/money';
import { screens } from '@/lib/navigation';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';

export const generateMetadata = screenMetadata('demoTrades');

type Level = 'bronze' | 'silver' | 'gold' | 'platinum' | 'diamond';

// The manager's trades with virtual money (redesign step 9a). Every limit and result comes
// from the database, which checks them all again when the person joins.
export default async function Page({ params, searchParams }: PageProps<'/[locale]/demo/trades'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale });
  const supabase = await supabaseServer();
  const { language, money, auth, trades, demo } = await getMessages();
  const code = (await searchParams).code;

  // The wallet opens the account on the first visit, so it is read before the rest.
  const wallet = await supabase.rpc('get_my_demo_wallet');
  const [cards, mine, auto, instruments, summary] = await Promise.all([
    supabase.rpc('get_demo_trade_cards'),
    supabase.rpc('get_my_demo_trades'),
    supabase.rpc('get_my_demo_auto_participation'),
    supabase.rpc('get_instruments'),
    supabase.rpc('get_my_demo_summary'),
  ]);
  const myWallet = wallet.data?.[0] as DemoWallet | undefined;
  const week = summary.data?.[0] as DemoSummary | undefined;
  const failed =
    wallet.error || cards.error || mine.error || auto.error || instruments.error || summary.error;
  // At their real level, the person would have joined fewer of this week's demo trades.
  const fewer =
    week?.level && week.level_weekly_trades !== null && week.week_joined > week.level_weekly_trades;

  return (
    <>
      <TradingHeader locale={locale} space="demo" current="demoTrades" />
      {wallet.error?.code === 'PT503' ? (
        <Notice title={t('demo.wallet.notAvailable')} />
      ) : failed || !myWallet ? (
        <Notice kind="error" title={t('trades.errors.loadFailed')} />
      ) : (
        <NextIntlClientProvider messages={{ language, money, auth, trades, demo }}>
          <p className="text-muted-foreground">
            {t('demo.trades.intro', { fee: parseUsdt(myWallet.performance_fee).toFixed() })}{' '}
            {t('demo.trades.noLimit')}
          </p>
          {fewer && week.level && (
            <div
              role="status"
              data-testid="demo-week"
              className="flex flex-col gap-3 rounded-2xl bg-card p-4"
            >
              <div className="flex items-start gap-3">
                <span
                  aria-hidden="true"
                  className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-tint text-on-tint"
                >
                  <Ticket className="size-5" />
                </span>
                <p>
                  {t('demo.trades.week', {
                    level: t(`trades.limits.levels.${week.level as Level}`),
                    allowed: week.level_weekly_trades ?? 0,
                    joined: week.week_joined,
                  })}
                </p>
              </div>
              <Link
                href={screens.levels}
                className="inline-flex min-h-touch items-center self-start font-semibold text-primary"
              >
                {t('demo.trades.weekLink')}
              </Link>
            </div>
          )}
          <DemoTradeBoard
            cards={(cards.data ?? []) as DemoTradeCard[]}
            initialCode={typeof code === 'string' ? code : null}
          />
          <MyTrades locale={locale} trades={(mine.data ?? []) as MyTrade[]} />
          <AutoParticipationForm
            rpc="set_my_demo_auto_participation"
            rules={t('demo.trades.autoRules')}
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
