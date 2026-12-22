import { Layers, Trophy } from 'lucide-react';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import type { DemoWallet } from '@/components/demo/types';
import { buttonStyles } from '@/components/ui/button-styles';
import { EmptyState, Notice } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { localized } from '@/lib/challenges';
import {
  shownCompetition,
  tradableCompetition,
  type CompetitionAccount,
  type CompetitionView,
} from '@/lib/competitions';
import { screens, type Space } from '@/lib/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';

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

/**
 * Which demo account the screen trades: the personal one, or a competition's (step 9c-1).
 * Shown once the person has joined a running competition, or is looking at one.
 */
async function AccountSwitch({
  locale,
  competition,
  current,
}: {
  locale: Locale;
  competition: CompetitionView;
  current: 'personal' | 'competition';
}) {
  const t = await getTranslations({ locale, namespace: 'competition.switch' });
  const options = [
    { key: 'personal', href: { pathname: '/demo/trading' }, label: t('personal') },
    {
      key: 'competition',
      href: { pathname: '/demo/trading', query: { competition: String(competition.id) } },
      label: t('competition', { title: localized(locale, competition).title }),
    },
  ] as const;
  return (
    <nav aria-label={t('label')} data-testid="account-switch">
      <ul className="flex flex-wrap gap-2">
        {options.map((option) => (
          <li key={option.key}>
            <Link
              href={option.href}
              aria-current={option.key === current ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-touch pressable items-center rounded-full px-4 text-sm font-semibold',
                option.key === current
                  ? 'bg-foreground text-background'
                  : 'bg-muted text-foreground hover:bg-muted/70',
              )}
            >
              {option.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** A competition open for joining, for someone who has not joined it yet. */
async function JoinInvite({
  locale,
  competition,
}: {
  locale: Locale;
  competition: CompetitionView;
}) {
  const t = await getTranslations({ locale, namespace: 'competition.switch' });
  return (
    <Link
      href={screens.demoCompetition}
      className="flex min-h-touch pressable items-center gap-3 rounded-2xl bg-card px-4 py-3"
      data-testid="competition-invite"
    >
      <Trophy aria-hidden="true" className="size-5 shrink-0 text-primary" />
      <span className="flex-1 font-semibold">
        {t('invite', { title: localized(locale, competition).title })}
      </span>
    </Link>
  );
}

/**
 * Demo trading (redesign steps 9b-1 and 9c-1): read on the server, then the client panel.
 * `competition` trades the account of a competition the person joined; otherwise the
 * personal demo account.
 */
async function DemoMyTrading({
  locale,
  competition,
}: {
  locale: Locale;
  competition: number | null;
}) {
  const t = await getTranslations({ locale });
  const supabase = await supabaseServer();
  // The wallet opens the demo account on the first visit, so it is read first.
  const wallet = await supabase.rpc('get_my_demo_wallet');
  if (wallet.error?.code === 'PT503') return <Notice title={t('demo.wallet.notAvailable')} />;
  // Competitions are an extra: if they cannot be read, the personal account still trades.
  const competitions = await supabase.rpc('get_competitions');
  const list = competitions.error ? [] : (competitions.data ?? []);
  const asked = competition === null ? null : (list.find((c) => c.id === competition) ?? null);
  const book = asked?.joined ? asked : null;
  const read = book ? { p_competition: book.id } : {};
  const [instruments, positions, rules, orders, stats, account] = await Promise.all([
    supabase.rpc('get_demo_instruments'),
    supabase.rpc('get_my_demo_positions', read),
    supabase.rpc('get_demo_order_rules'),
    supabase.rpc('get_my_demo_orders', read),
    book ? Promise.resolve(null) : supabase.rpc('get_my_demo_stats'),
    book ? supabase.rpc('get_my_competition_account', { p_competition: book.id }) : null,
  ]);
  const closed = instruments.error?.code === 'PT503';
  const mine = wallet.data?.[0] as DemoWallet | undefined;
  const entry = account?.data?.[0] as CompetitionAccount | undefined;
  if (
    !mine ||
    wallet.error ||
    positions.error ||
    (instruments.error && !closed) ||
    (book && (account?.error || !entry))
  ) {
    return <Notice kind="error" title={t('trades.errors.loadFailed')} />;
  }
  // Pending orders and the figures are extras: if they cannot be read, the screen still trades.
  const orderRules = (rules.data?.[0] as DemoOrderRules | undefined) ?? { open: false, days: null };
  const switchTo = book ?? tradableCompetition(list);
  const invite = shownCompetition(list);
  return (
    <div className="flex flex-col gap-4">
      {switchTo ? (
        <AccountSwitch
          locale={locale}
          competition={switchTo}
          current={book ? 'competition' : 'personal'}
        />
      ) : (
        invite?.can_join && !invite.joined && <JoinInvite locale={locale} competition={invite} />
      )}
      <DemoTrading
        instruments={(instruments.data ?? []) as DemoInstrument[]}
        positions={(positions.data ?? []) as DemoPosition[]}
        orders={orders.error ? [] : ((orders.data ?? []) as DemoOrder[])}
        orderRules={rules.error || orders.error ? { open: false, days: null } : orderRules}
        stats={!stats || stats.error ? null : ((stats.data?.[0] as DemoStats | undefined) ?? null)}
        available={entry ? entry.available : mine.available}
        closed={closed}
        competition={book && entry ? { id: book.id, trading: entry.trading } : null}
      />
    </div>
  );
}

/**
 * "My trading": the market, the order ticket and the open positions. In the demo space it
 * trades virtual money (step 9b-1). In the real space execution is not built: prices come
 * from the public feed and nothing is read from or written to an account.
 */
export async function MyTrading({
  locale,
  space,
  competition = null,
}: {
  locale: Locale;
  space: Space;
  /** The competition whose account the demo screen trades; null for the personal one. */
  competition?: number | null;
}) {
  const { trading, money } = await getMessages({ locale });
  if (space === 'demo') {
    return (
      <NextIntlClientProvider messages={{ trading, money }}>
        <DemoMyTrading locale={locale} competition={competition} />
      </NextIntlClientProvider>
    );
  }
  return (
    <NextIntlClientProvider messages={{ trading, money }}>
      {/* Wide screens: the chart and the positions on one side, the ticket beside them. */}
      <div data-wide className="grid rise-stagger grid-cols-1 gap-6 lg:grid-cols-3 lg:items-start">
        <div className="min-w-0 lg:col-span-2">
          <MarketView />
        </div>
        <div className="min-w-0 lg:sticky lg:top-24 lg:col-start-3 lg:row-span-2 lg:row-start-1">
          <OrderTicket space={space} />
        </div>
        <div className="min-w-0 lg:col-span-2">
          <OpenPositions locale={locale} space={space} />
        </div>
      </div>
    </NextIntlClientProvider>
  );
}
