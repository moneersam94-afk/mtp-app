import {
  ArrowDownLeft,
  ArrowDownToLine,
  ArrowUpFromLine,
  ArrowUpRight,
  ExternalLink,
  FileText,
} from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { Amount } from '@/components/ui/amount';
import { buttonStyles } from '@/components/ui/button-styles';
import { Notice } from '@/components/ui/display';
import { SelectField, TextField } from '@/components/ui/field';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { parseUsdt } from '@/lib/money';
import { formatUsdt } from '@/lib/money/format';
import {
  historyCategories,
  historySearch,
  type HistoryFilter,
  type HistoryRow,
} from '@/lib/wallet/history';
import { cn } from '@/lib/utils';

import { HideBalancesButton, Masked } from './balance-privacy';
import { LocalTime } from './local-time';

export type Balances = {
  available: string;
  in_trades: string;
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

/** The total, large, on the brand card, then the four balances. Shown short (two decimals, cut). */
export async function WalletSummary({ locale, balances }: { locale: Locale; balances: Balances }) {
  const t = await getTranslations({ locale, namespace: 'wallet' });
  const money = await getTranslations({ locale, namespace: 'money' });
  const hidden = t('privacy.hidden');
  const total = formatUsdt(parseUsdt(balances.total), 'short').text;
  return (
    <div className="flex flex-col gap-2">
      <section
        aria-labelledby="balances-title"
        className="hero-card flex flex-col gap-5 rounded-2xl p-5 shadow-floating sm:p-6"
      >
        <div className="relative flex items-center justify-between gap-2">
          <h2 id="balances-title" className="text-sm text-on-hero-secondary">
            {t('balances.total')}
          </h2>
          <HideBalancesButton hide={t('privacy.hide')} show={t('privacy.show')} />
        </div>
        <p data-testid="wallet-total" className="relative flex flex-wrap items-baseline gap-x-2">
          <Masked label={hidden}>
            <bdi
              dir="ltr"
              className={cn(
                'font-semibold wrap-anywhere tabular-nums',
                total.length > 9 ? 'amount-hero-long' : 'amount-hero',
              )}
            >
              {total}
            </bdi>
          </Masked>
          <span className="text-base text-on-hero-secondary">{money('unit')}</span>
        </p>
        <dl className="relative grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
          {(['available', 'in_trades', 'pending_withdrawal', 'pending_rewards'] as const).map(
            (key) => (
              <div key={key} className="flex min-w-0 flex-col">
                <dt className="text-on-hero-secondary">{t(`balances.${key}`)}</dt>
                <dd data-testid={`wallet-${key}`} className="font-semibold wrap-anywhere">
                  <Masked label={hidden}>
                    <Amount value={parseUsdt(balances[key])} precision="short" />
                  </Masked>
                </dd>
              </div>
            ),
          )}
        </dl>
      </section>
      <p className="px-1 text-sm text-muted-foreground">
        {t('balances.totalNote')}. {t('balances.pendingRewardsNote')}
      </p>
    </div>
  );
}

/** Deposit, withdraw and the statement, as three large buttons under the card. */
export async function WalletActions({ locale }: { locale: Locale }) {
  const t = await getTranslations({ locale, namespace: 'wallet' });
  const actions = [
    { href: '/real/wallet/deposit', label: t('depositLink'), Icon: ArrowDownToLine },
    { href: '/real/wallet/withdraw', label: t('withdrawLink'), Icon: ArrowUpFromLine },
    { href: '/real/wallet/history#statement', label: t('statementLink'), Icon: FileText },
  ] as const;
  return (
    <ul className="flex flex-wrap gap-3">
      {actions.map(({ href, label, Icon }) => (
        <li key={href} className="min-w-20 flex-1">
          <Link
            href={href}
            className="flex h-full min-h-touch pressable flex-col items-center justify-center gap-2 rounded-2xl bg-card px-1 py-3 text-center text-sm font-semibold hover:bg-muted"
          >
            <span className="inline-flex size-10 items-center justify-center rounded-full bg-tint text-on-tint">
              <Icon aria-hidden="true" className="size-5" />
            </span>
            {label}
          </Link>
        </li>
      ))}
    </ul>
  );
}

export async function WalletStats({ locale, stats }: { locale: Locale; stats: Stats }) {
  const t = await getTranslations({ locale, namespace: 'wallet' });
  const rows = [
    ['deposits', 'deposits'],
    ['withdrawals', 'withdrawals'],
    ['tradeResult', 'trade_result'],
    ['tradeResultThisMonth', 'trade_result_this_month'],
    ['performanceFees', 'performance_fees'],
    ['withdrawalFees', 'withdrawal_fees'],
    ['referralGen1', 'referral_rewards_gen1'],
    ['referralGen2', 'referral_rewards_gen2'],
    ['joiningRewards', 'joining_rewards'],
    ['challengeRewards', 'challenge_rewards'],
  ] as const;
  return (
    <section aria-labelledby="stats-title" className="flex flex-col gap-3">
      <h2 id="stats-title" className="text-lg font-semibold">
        {t('stats.title')}
      </h2>
      <ul className="flex flex-wrap gap-3">
        {rows.map(([label, key]) => (
          <li key={key} className="flex min-w-32 flex-1 flex-col gap-1 rounded-2xl bg-card p-4">
            <span className="text-sm text-muted-foreground">{t(`stats.${label}`)}</span>
            <span data-testid={`stat-${key}`} className="font-semibold wrap-anywhere">
              <Masked label={t('privacy.hidden')}>
                <Amount value={parseUsdt(stats[key])} precision="short" />
              </Masked>
            </span>
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted-foreground">{t('stats.monthNote')}</p>
    </section>
  );
}

/** Movements, newest first, exact to the last decimal. */
async function HistoryList({ locale, rows }: { locale: Locale; rows: HistoryRow[] }) {
  const t = await getTranslations({ locale, namespace: 'wallet' });
  return (
    <ul
      data-testid="wallet-history"
      className="flex flex-col divide-y divide-border rounded-2xl bg-card px-4"
    >
      {rows.map((row) => {
        const out = row.amount.startsWith('-');
        const Icon = out ? ArrowUpRight : ArrowDownLeft;
        return (
          <li key={row.entry_id} className="flex flex-col gap-1 py-3" data-entry={row.entry_id}>
            {/* At large text sizes the amount moves under the words instead of off the screen. */}
            <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
              <span
                aria-hidden="true"
                className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"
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
                      `balances.${row.account as 'in_trades' | 'pending_withdrawal' | 'pending_rewards'}`,
                    )}
                  </span>
                )}
                <span className="text-sm text-muted-foreground">
                  <LocalTime iso={row.created_at} locale={locale} />
                </span>
              </div>
              <span data-testid="history-amount" className="ms-auto shrink-0 font-semibold">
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
  const filtered = Boolean(filter.category || filter.from || filter.to);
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
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TextField
            label={t('history.from')}
            name="from"
            type="date"
            dir="ltr"
            className="min-w-0"
            defaultValue={filter.from ?? ''}
          />
          <TextField
            label={t('history.to')}
            name="to"
            type="date"
            dir="ltr"
            className="min-w-0"
            defaultValue={filter.to ?? ''}
          />
        </div>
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
