import { getTranslations } from 'next-intl/server';
import { ExternalLink } from 'lucide-react';

import { Amount } from '@/components/ui/amount';
import { buttonStyles } from '@/components/ui/button-styles';
import { Notice } from '@/components/ui/display';
import { SelectField, TextField } from '@/components/ui/field';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { parseUsdt } from '@/lib/money';
import {
  historyCategories,
  historySearch,
  type HistoryFilter,
  type HistoryRow,
} from '@/lib/wallet/history';
import { cn } from '@/lib/utils';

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

const rowClass = 'flex min-h-12 items-center justify-between gap-4 py-2';

/** The total, large, then the four balances as rows. Totals are shown short (two decimals, cut). */
export async function WalletSummary({ locale, balances }: { locale: Locale; balances: Balances }) {
  const t = await getTranslations({ locale, namespace: 'wallet.balances' });
  return (
    <section aria-labelledby="balances-title" className="flex flex-col gap-3">
      <h2 id="balances-title" className="sr-only">
        {t('title')}
      </h2>
      <div className="flex flex-col gap-1">
        <p className="text-muted-foreground">{t('total')}</p>
        <div data-testid="wallet-total">
          <Amount value={parseUsdt(balances.total)} size="hero" precision="short" />
        </div>
        <p className="text-sm text-muted-foreground">{t('totalNote')}</p>
      </div>
      <ul className="flex flex-col divide-y divide-border rounded-xl bg-card px-4">
        {(['available', 'in_trades', 'pending_withdrawal'] as const).map((key) => (
          <li key={key} className={rowClass}>
            <span>{t(key)}</span>
            <span data-testid={`wallet-${key}`}>
              <Amount value={parseUsdt(balances[key])} precision="short" />
            </span>
          </li>
        ))}
        <li className="flex flex-col py-2">
          <div className="flex min-h-10 items-center justify-between gap-4">
            <span>{t('pending_rewards')}</span>
            <span data-testid="wallet-pending_rewards">
              <Amount value={parseUsdt(balances.pending_rewards)} precision="short" />
            </span>
          </div>
          <p className="text-sm text-muted-foreground">{t('pendingRewardsNote')}</p>
        </li>
      </ul>
    </section>
  );
}

export async function WalletStats({ locale, stats }: { locale: Locale; stats: Stats }) {
  const t = await getTranslations({ locale, namespace: 'wallet.stats' });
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
        {t('title')}
      </h2>
      <ul className="flex flex-col divide-y divide-border rounded-xl bg-card px-4">
        {rows.map(([label, key]) => (
          <li key={key} className={rowClass}>
            <span>{t(label)}</span>
            <span data-testid={`stat-${key}`}>
              <Amount value={parseUsdt(stats[key])} precision="short" />
            </span>
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted-foreground">{t('monthNote')}</p>
    </section>
  );
}

/** Every movement, newest first, exact to the last decimal. */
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
      <h2 id="history-title" className="text-lg font-semibold">
        {t('history.title')}
      </h2>

      <form method="get" className="flex flex-col gap-3 rounded-xl bg-card p-4">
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
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            label={t('history.from')}
            name="from"
            type="date"
            dir="ltr"
            defaultValue={filter.from ?? ''}
          />
          <TextField
            label={t('history.to')}
            name="to"
            type="date"
            dir="ltr"
            defaultValue={filter.to ?? ''}
          />
        </div>
        <p className="text-sm text-muted-foreground">{t('history.daysNote')}</p>
        <div className="flex flex-wrap gap-3">
          <button type="submit" className={buttonStyles({ variant: 'primary' })}>
            {t('history.apply')}
          </button>
          {filtered && (
            <Link href="/real/wallet" className={buttonStyles({ variant: 'plain' })}>
              {t('history.reset')}
            </Link>
          )}
        </div>
      </form>

      {rows.length === 0 ? (
        <Notice title={filtered ? t('history.emptyFiltered') : t('history.empty')} />
      ) : (
        <ul
          data-testid="wallet-history"
          className="flex flex-col divide-y divide-border rounded-xl bg-card px-4"
        >
          {rows.map((row) => (
            <li key={row.entry_id} className="flex flex-col gap-1 py-3" data-entry={row.entry_id}>
              <div className="flex items-start justify-between gap-4">
                <div className="flex min-w-0 flex-col">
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
                <span data-testid="history-amount" className={cn('shrink-0 font-semibold')}>
                  <bdi dir="ltr" className="tabular-nums">
                    {row.amount.startsWith('-') ? '−' : '+'}
                    <Amount value={parseUsdt(row.amount.replace(/^-/, ''))} />
                  </bdi>
                </span>
              </div>
              {row.tx_hash && (
                <a
                  href={`https://bscscan.com/tx/${row.tx_hash}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center gap-1 self-start text-sm underline underline-offset-4"
                >
                  {t('history.viewTransaction')}
                  <ExternalLink aria-hidden="true" className="size-4" />
                </a>
              )}
            </li>
          ))}
        </ul>
      )}

      {hasMore && last && (
        <Link
          href={`/real/wallet${historySearch(filter, { before: last.entry_id })}`}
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
    <section aria-labelledby="statement-title" className="flex flex-col gap-3">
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
