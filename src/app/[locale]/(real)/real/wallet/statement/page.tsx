import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { Amount } from '@/components/ui/amount';
import { buttonStyles } from '@/components/ui/button-styles';
import { Notice } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import { PrintButton } from '@/components/wallet/print-button';
import { WalletSubHeader } from '@/components/wallet/wallet-sub-header';
import { Link } from '@/i18n/navigation';
import { parseUsdt } from '@/lib/money';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';
import type { historyCategories } from '@/lib/wallet/history';
import { historySearch, readHistoryFilter } from '@/lib/wallet/history';
import { loadStatement } from '@/lib/wallet/statement';

type Props = PageProps<'/[locale]/real/wallet/statement'>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({
    locale: await readLocale(params),
    namespace: 'wallet.statement',
  });
  return { title: t('title') };
}

// A statement to print or save as PDF from the browser (approved for task 1.4).
export default async function StatementPage({ params, searchParams }: Props) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'wallet' });
  const filter = { ...readHistoryFilter(await searchParams), before: null };
  const result = await loadStatement(await supabaseServer(), filter);
  const generated = new Date().toISOString().slice(0, 16).replace('T', ' ');

  return (
    <>
      <WalletSubHeader locale={locale} title={t('statement.title')}>
        <p className="text-muted-foreground">
          {filter.from || filter.to
            ? t('statement.period', {
                from: filter.from ?? t('statement.beginning'),
                to: filter.to ?? t('statement.today'),
              })
            : t('statement.allTime')}
          {filter.category && ` · ${t(`categories.${filter.category}`)}`}
        </p>
        <p className="text-sm text-muted-foreground">
          {t('statement.generated', { time: generated })}
        </p>
      </WalletSubHeader>

      <div className="flex flex-wrap gap-3 print:hidden">
        <PrintButton label={t('statement.printNow')} />
        <Link
          href={`/real/wallet/history${historySearch(filter)}`}
          className={buttonStyles({ variant: 'plain' })}
        >
          {t('statement.back')}
        </Link>
      </div>

      {'error' in result ? (
        <Notice kind="error" title={t('deposit.error')} />
      ) : (
        <>
          {result.truncated && <Notice kind="error" title={t('statement.truncated')} />}
          <p className="text-sm text-muted-foreground">
            {t('statement.rows', { count: result.rows.length })}
          </p>
          <table className="w-full border-collapse text-sm" data-testid="statement-table">
            <thead>
              <tr className="border-b text-start">
                <th className="py-2 text-start font-semibold">{t('history.category')}</th>
                <th className="py-2 text-start font-semibold">{t('statement.title')}</th>
                <th className="py-2 text-end font-semibold">USDT</th>
              </tr>
            </thead>
            <tbody>
              {result.rows.map((row) => (
                <tr key={row.entry_id} className="border-b align-top">
                  <td className="py-2 pe-2">
                    {t(`categories.${row.category as (typeof historyCategories)[number]}`)}
                    {row.account !== 'available' &&
                      ` · ${t(`balances.${row.account as 'in_trades' | 'in_positions' | 'casino' | 'pending_withdrawal' | 'pending_rewards'}`)}`}
                  </td>
                  <td className="py-2 pe-2">
                    <LocalTime iso={row.created_at} locale={locale} />
                  </td>
                  <td className="py-2 text-end" data-testid="statement-amount">
                    <bdi dir="ltr" className="tabular-nums">
                      {row.amount.startsWith('-') ? '−' : '+'}
                      <Amount value={parseUsdt(row.amount.replace(/^-/, ''))} />
                    </bdi>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}
