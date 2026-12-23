import {
  ArrowDownLeft,
  ArrowUpRight,
  CirclePlus,
  Crown,
  ExternalLink,
  FileText,
  Gift,
  TrendingDown,
  TrendingUp,
  Upload,
} from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { Amount } from '@/components/ui/amount';
import { buttonStyles } from '@/components/ui/button-styles';
import { Notice } from '@/components/ui/display';
import { SelectField } from '@/components/ui/field';
import { InfoTip } from '@/components/ui/overlay';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { parseUsdt } from '@/lib/money';
import { formatUsdt } from '@/lib/money/format';
import {
  historyCategories,
  historyPeriods,
  historySearch,
  type HistoryFilter,
  type HistoryRow,
} from '@/lib/wallet/history';
import { cn } from '@/lib/utils';

import { levelColor, levelMetal, type Level } from '@/components/levels/levels';

import { HideBalancesButton, Masked } from './balance-privacy';
import { BalanceTrend } from './balance-trend';
import { heroResultTone } from './result-tone';
import { HistoryPeriodField } from './history-period';
import { LocalTime } from './local-time';

export type Balances = {
  available: string;
  in_trades: string;
  in_positions: string;
  casino: string;
  pending_withdrawal: string;
  pending_rewards: string;
  total: string;
};

export type Stats = {
  deposits: string;
  withdrawals: string;
  trade_result: string;
  trade_result_this_month: string;
  performance_fees: string;
  withdrawal_fees: string;
  referral_rewards_gen1: string;
  referral_rewards_gen2: string;
  joining_rewards: string;
  challenge_rewards: string;
};

/** "Hi, name" over the wallet, and the level as a chip that leads to the levels. */
export async function WalletGreeting({
  locale,
  name,
  level,
}: {
  locale: Locale;
  name: string | null;
  level: string | null;
}) {
  const t = await getTranslations({ locale, namespace: 'wallet' });
  const names = await getTranslations({ locale, namespace: 'trades.limits.levels' });
  const known = level && level in levelColor ? (level as Level) : null;
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="min-w-0 truncate text-muted-foreground">
        {name ? t('greeting', { name }) : t('greetingNoName')} <span aria-hidden="true">👋</span>
      </p>
      {known && (
        <Link
          href="/account/levels"
          data-testid="wallet-level"
          className={cn(
            'inline-flex min-h-touch shrink-0 pressable items-center gap-1.5 rounded-full px-4 text-sm font-semibold shadow-floating',
            levelMetal[known],
          )}
        >
          <Crown aria-hidden="true" className="size-4" />
          {names(known)}
        </Link>
      )}
    </div>
  );
}

/**
 * The total, large, on the brand card with the cents set back, this week's trade result and
 * the line of the last days under it. Then the three balances as tiles. Shown short (two
 * decimals, cut).
 */
export async function WalletSummary({
  locale,
  balances,
  weekResult,
  trend,
}: {
  locale: Locale;
  balances: Balances;
  /** get_my_trade_result_this_week; the chip is left out without it. */
  weekResult?: string | null;
  /** get_my_balance_trend totals, oldest first; the line is left out without them. */
  trend?: string[] | null;
}) {
  const t = await getTranslations({ locale, namespace: 'wallet' });
  const money = await getTranslations({ locale, namespace: 'money' });
  const shell = await getTranslations({ locale, namespace: 'shell' });
  const hidden = t('privacy.hidden');
  const total = formatUsdt(parseUsdt(balances.total), 'short').text;
  const [whole, cents] = total.split('.');
  const week = weekResult == null ? null : formatUsdt(parseUsdt(weekResult), 'short');
  const WeekIcon = week?.sign === 'negative' ? TrendingDown : TrendingUp;
  return (
    <div className="flex flex-col gap-3">
      <section
        aria-labelledby="balances-title"
        className="hero-card flex flex-col gap-4 rounded-2xl p-5 shadow-floating sm:p-6"
      >
        <div className="relative flex flex-wrap items-center justify-between gap-2">
          <h2 id="balances-title" className="min-w-0 text-sm text-on-hero-secondary">
            {t('balances.total')}
          </h2>
          <div className="ms-auto flex items-center">
            <InfoTip label={shell('moreInfo')}>
              {t('balances.totalNote')}. {t('balances.pendingRewardsNote')}
            </InfoTip>
            <HideBalancesButton hide={t('privacy.hide')} show={t('privacy.show')} />
          </div>
        </div>
        <p data-testid="wallet-total" className="relative flex flex-wrap items-baseline gap-x-2">
          <Masked label={hidden}>
            <bdi
              dir="ltr"
              className={cn(
                'font-display font-semibold wrap-anywhere tabular-nums',
                total.length > 9 ? 'amount-hero-long' : 'amount-hero',
              )}
            >
              {whole}
              <span className="text-on-hero-secondary">.{cents}</span>
            </bdi>
          </Masked>
          <span className="text-base text-on-hero-secondary">{money('unit')}</span>
        </p>
        {trend && <BalanceTrend totals={trend} label={t('balances.trend')} />}
        <div className="relative flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
          {week && (
            <p
              data-testid="wallet-week-result"
              className={cn(
                'inline-flex max-w-full flex-wrap items-center gap-x-2 rounded-2xl px-3 py-1.5 ring-1',
                heroResultTone(week.sign).chip,
              )}
            >
              <WeekIcon
                aria-hidden="true"
                className={cn('size-4 shrink-0', heroResultTone(week.sign).text)}
              />
              <span className="text-on-hero-secondary">{t('stats.tradeResultThisWeek')}</span>
              <Masked label={hidden}>
                <bdi
                  dir="ltr"
                  className={cn(
                    'font-display font-semibold tabular-nums',
                    heroResultTone(week.sign).text,
                  )}
                >
                  {week.sign === 'negative' ? '−' : week.sign === 'positive' ? '+' : ''}
                  {week.text}
                </bdi>
              </Masked>
            </p>
          )}
          <p className="inline-flex flex-wrap items-center gap-x-2">
            <Gift aria-hidden="true" className="size-4 shrink-0 text-on-hero-secondary" />
            <span className="text-on-hero-secondary">{t('balances.pending_rewards')}</span>
            <span data-testid="wallet-pending_rewards" className="font-semibold">
              <Masked label={hidden}>
                <Amount value={parseUsdt(balances.pending_rewards)} precision="short" />
              </Masked>
            </span>
            <span className="text-on-hero-secondary">{money('unit')}</span>
          </p>
        </div>
      </section>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {(['available', 'in_trades', 'in_positions', 'casino', 'pending_withdrawal'] as const).map(
          (key) => (
            <div
              key={key}
              className="flex min-w-0 flex-col gap-2 rounded-2xl bg-card p-3 first:col-span-2 sm:p-4 sm:first:col-span-1"
            >
              <dt className="text-sm text-muted-foreground">{t(`balances.${key}`)}</dt>
              <dd
                data-testid={`wallet-${key}`}
                className="font-display text-lg font-semibold wrap-anywhere sm:text-xl"
              >
                <Masked label={hidden}>
                  <Amount value={parseUsdt(balances[key])} precision="short" />
                </Masked>
              </dd>
            </div>
          ),
        )}
      </dl>
    </div>
  );
}

/** Deposit, withdraw and the statement, as a row of pills under the balances. */
export async function WalletActions({ locale }: { locale: Locale }) {
  const t = await getTranslations({ locale, namespace: 'wallet' });
  const actions = [
    { href: '/real/wallet/deposit', label: t('depositLink'), Icon: CirclePlus, main: true },
    { href: '/real/wallet/withdraw', label: t('withdrawLink'), Icon: Upload, main: false },
    {
      href: '/real/wallet/history#statement',
      label: t('statementLink'),
      Icon: FileText,
      main: false,
    },
  ] as const;
  return (
    <ul className="flex gap-2">
      {actions.map(({ href, label, Icon, main }) => (
        <li key={href} className="min-w-0 flex-auto">
          <Link
            href={href}
            className={cn(
              buttonStyles({ variant: main ? 'primary' : 'secondary' }),
              'min-h-14 w-full gap-1 px-1.5 text-sm wrap-anywhere sm:gap-1.5 sm:px-2 sm:text-base',
              !main && 'glass-edge',
            )}
          >
            <Icon aria-hidden="true" className="size-4 shrink-0 sm:size-5" />
            {label}
          </Link>
        </li>
      ))}
    </ul>
  );
}

export async function WalletStats({ locale, stats }: { locale: Locale; stats: Stats }) {
  const t = await getTranslations({ locale, namespace: 'wallet' });
  const shell = await getTranslations({ locale, namespace: 'shell' });
  // One card, four short groups: reading a column of figures beats ten equal tiles.
  const groups = [
    [
      'money',
      [
        ['deposits', 'deposits'],
        ['withdrawals', 'withdrawals'],
      ],
    ],
    [
      'results',
      [
        ['tradeResult', 'trade_result'],
        ['tradeResultThisMonth', 'trade_result_this_month'],
      ],
    ],
    [
      'fees',
      [
        ['performanceFees', 'performance_fees'],
        ['withdrawalFees', 'withdrawal_fees'],
      ],
    ],
    [
      'rewards',
      [
        ['referralGen1', 'referral_rewards_gen1'],
        ['referralGen2', 'referral_rewards_gen2'],
        ['joiningRewards', 'joining_rewards'],
        ['challengeRewards', 'challenge_rewards'],
      ],
    ],
  ] as const;
  return (
    <section aria-labelledby="stats-title" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-1">
        <h2 id="stats-title" className="text-lg font-semibold">
          {t('stats.title')}
        </h2>
        <InfoTip label={shell('moreInfo')}>{t('stats.monthNote')}</InfoTip>
      </div>
      <div className="grid grid-cols-1 gap-x-8 gap-y-5 rounded-2xl bg-card p-4 sm:grid-cols-2 sm:p-5">
        {groups.map(([group, rows]) => (
          <div key={group} className="flex min-w-0 flex-col gap-1">
            <h3 className="text-sm font-semibold text-muted-foreground">
              {t(`stats.groups.${group}`)}
            </h3>
            <dl className="flex flex-col divide-y">
              {rows.map(([label, key]) => (
                <div
                  key={key}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2.5"
                >
                  <dt className="min-w-0">{t(`stats.${label}`)}</dt>
                  <dd
                    data-testid={`stat-${key}`}
                    className="ms-auto font-display font-semibold wrap-anywhere"
                  >
                    <Masked label={t('privacy.hidden')}>
                      <Amount value={parseUsdt(stats[key])} precision="short" />
                    </Masked>
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Movements, newest first, exact to the last decimal. */
async function HistoryList({ locale, rows }: { locale: Locale; rows: HistoryRow[] }) {
  const t = await getTranslations({ locale, namespace: 'wallet' });
  return (
    <ul data-testid="wallet-history" className="flex flex-col gap-1.5">
      {rows.map((row) => {
        const out = row.amount.startsWith('-');
        const Icon = out ? ArrowUpRight : ArrowDownLeft;
        return (
          <li
            key={row.entry_id}
            className="flex flex-col gap-1 rounded-2xl bg-card p-3 sm:p-4"
            data-entry={row.entry_id}
          >
            {/* At large text sizes the amount moves under the words instead of off the screen. */}
            <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
              <span
                aria-hidden="true"
                className={cn(
                  'inline-flex size-11 shrink-0 items-center justify-center rounded-full',
                  out ? 'bg-loss/15 text-loss' : 'bg-profit/15 text-profit',
                )}
              >
                <Icon className="size-5" />
              </span>
              <div className="flex min-w-0 grow basis-32 flex-col">
                <span className="font-semibold">
                  {t(`categories.${row.category as (typeof historyCategories)[number]}`)}
                </span>
                {row.account !== 'available' && (
                  <span className="text-sm text-muted-foreground">
                    {t(
                      `balances.${row.account as 'in_trades' | 'in_positions' | 'casino' | 'pending_withdrawal' | 'pending_rewards'}`,
                    )}
                  </span>
                )}
                <span className="text-sm text-muted-foreground">
                  <LocalTime iso={row.created_at} locale={locale} />
                </span>
              </div>
              <span
                data-testid="history-amount"
                className={cn(
                  'ms-auto shrink-0 font-display text-lg font-semibold',
                  !out && 'text-profit',
                )}
              >
                <Masked label={t('privacy.hidden')}>
                  <bdi dir="ltr" className="tabular-nums">
                    {out ? '−' : '+'}
                    <Amount value={parseUsdt(row.amount.replace(/^-/, ''))} />
                  </bdi>
                </Masked>
              </span>
            </div>
            {row.tx_hash && (
              <a
                href={`https://bscscan.com/tx/${row.tx_hash}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-touch max-w-full items-center gap-1 self-start text-sm underline underline-offset-4"
              >
                <span className="min-w-0">{t('history.viewTransaction')}</span>
                <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The last few movements on the wallet, and the way to all of them. */
export async function WalletRecent({ locale, rows }: { locale: Locale; rows: HistoryRow[] }) {
  const t = await getTranslations({ locale, namespace: 'wallet.history' });
  return (
    <section aria-labelledby="recent-title" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <h2 id="recent-title" className="text-lg font-semibold">
          {t('recent')}
        </h2>
        <Link
          href="/real/wallet/history"
          className="inline-flex min-h-touch items-center font-semibold text-primary"
        >
          {t('seeAll')}
        </Link>
      </div>
      {rows.length === 0 ? (
        <Notice title={t('empty')} />
      ) : (
        <HistoryList locale={locale} rows={rows} />
      )}
    </section>
  );
}

/** Every movement with the filter, a page at a time; the page's h1 (#history-title) names it. */
export async function WalletHistory({
  locale,
  rows,
  filter,
  hasMore,
}: {
  locale: Locale;
  rows: HistoryRow[];
  filter: HistoryFilter;
  hasMore: boolean;
}) {
  const t = await getTranslations({ locale, namespace: 'wallet' });
  const filtered = Boolean(filter.category || filter.period);
  const last = rows.at(-1);
  return (
    <section aria-labelledby="history-title" className="flex flex-col gap-3">
      <form method="get" className="flex flex-col gap-3 rounded-2xl bg-card p-4">
        <SelectField
          label={t('history.category')}
          name="category"
          defaultValue={filter.category ?? ''}
        >
          <option value="">{t('history.allCategories')}</option>
          {historyCategories.map((category) => (
            <option key={category} value={category}>
              {t(`categories.${category}`)}
            </option>
          ))}
        </SelectField>
        <HistoryPeriodField
          period={filter.period}
          from={filter.from}
          to={filter.to}
          labels={{
            period: t('history.period'),
            all: t('history.periods.all'),
            from: t('history.from'),
            to: t('history.to'),
          }}
          options={historyPeriods.map((value) => ({
            value,
            label: t(`history.periods.${value}`),
          }))}
        />
        <p className="text-sm text-muted-foreground">{t('history.daysNote')}</p>
        <div className="flex flex-wrap gap-3">
          <button type="submit" className={buttonStyles({ variant: 'primary' })}>
            {t('history.apply')}
          </button>
          {filtered && (
            <Link href="/real/wallet/history" className={buttonStyles({ variant: 'plain' })}>
              {t('history.reset')}
            </Link>
          )}
        </div>
      </form>

      {rows.length === 0 ? (
        <Notice title={filtered ? t('history.emptyFiltered') : t('history.empty')} />
      ) : (
        <HistoryList locale={locale} rows={rows} />
      )}

      {hasMore && last && (
        <Link
          href={`/real/wallet/history${historySearch(filter, { before: last.entry_id })}`}
          className={buttonStyles({ variant: 'secondary' })}
        >
          {t('history.more')}
        </Link>
      )}
    </section>
  );
}

/** The statement for the period chosen in the history filter. */
export async function WalletStatement({
  locale,
  filter,
}: {
  locale: Locale;
  filter: HistoryFilter;
}) {
  const t = await getTranslations({ locale, namespace: 'wallet.statement' });
  const search = historySearch({ ...filter, before: null });
  return (
    <section
      id="statement"
      aria-labelledby="statement-title"
      className="flex scroll-mt-24 flex-col gap-3 rounded-2xl bg-card p-4"
    >
      <h2 id="statement-title" className="text-lg font-semibold">
        {t('title')}
      </h2>
      <p className="text-muted-foreground">{t('intro')}</p>
      <div className="flex flex-wrap gap-3">
        <a
          href={`/api/wallet/statement${search}`}
          className={buttonStyles({ variant: 'secondary' })}
          download
        >
          {t('csv')}
        </a>
        <Link
          href={`/real/wallet/statement${search}`}
          className={buttonStyles({ variant: 'secondary' })}
        >
          {t('print')}
        </Link>
      </div>
    </section>
  );
}
