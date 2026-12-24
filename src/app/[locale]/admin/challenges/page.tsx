import type { Metadata } from 'next';
import { Plus } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { MarketingBudgetForm } from '@/components/admin/marketing-budget-form';
import { Amount } from '@/components/ui/amount';
import { buttonStyles } from '@/components/ui/button-styles';
import { DataTable, Notice, Tag } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import { loadAdminChallenges, loadMarketingBudget } from '@/lib/admin/challenges';
import { localized } from '@/lib/challenges';
import { parseUsdt } from '@/lib/money';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/challenges'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('challenges.title') };
}

export default async function Page({ params }: PageProps<'/[locale]/admin/challenges'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin' });
  const [{ challenges, failed }, { budget }] = await Promise.all([
    loadAdminChallenges(),
    loadMarketingBudget(),
  ]);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">{t('challenges.title')}</h1>
        <Link href="/admin/challenges/new" className={buttonStyles()}>
          <Plus aria-hidden="true" className="size-5 shrink-0" />
          {t('challenges.new')}
        </Link>
      </div>
      <section
        aria-labelledby="budget-title"
        className="flex flex-col gap-4 rounded-2xl bg-card p-5"
      >
        <h2 id="budget-title" className="text-lg font-semibold">
          {t('challenges.budget.title')}
        </h2>
        <p className="text-muted-foreground">{t('challenges.budget.lead')}</p>
        {budget && (
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {(
              [
                ['monthly', budget.monthly],
                ['spent', budget.spent],
                ['reserved', budget.reserved],
                ['free', budget.free],
              ] as const
            ).map(([key, value]) => (
              <div key={key} className="flex flex-col gap-1 rounded-xl bg-muted/50 p-3">
                <dt className="text-sm text-muted-foreground">{t(`challenges.budget.${key}`)}</dt>
                <dd className="font-semibold">
                  {value === null ? '—' : <Amount value={parseUsdt(value)} />}
                </dd>
              </div>
            ))}
          </dl>
        )}
        {budget?.monthly === null && <Notice title={t('challenges.budget.notSet')} />}
        <MarketingBudgetForm
          current={budget?.monthly ? parseUsdt(budget.monthly).toString() : null}
        />
      </section>

      {failed && <Notice kind="error" title={t('challenges.loadFailed')} />}
      {!failed && challenges.length === 0 && (
        <p className="text-muted-foreground">{t('challenges.empty')}</p>
      )}

      {challenges.length > 0 && (
        <DataTable
          caption={t('challenges.list')}
          columns={[
            { key: 'title', label: t('challenges.columns.title') },
            { key: 'status', label: t('challenges.columns.status') },
            { key: 'reward', label: t('challenges.columns.reward'), numeric: true },
            { key: 'starts', label: t('challenges.columns.starts'), date: true },
            { key: 'ends', label: t('challenges.columns.ends'), date: true },
          ]}
          rows={challenges.map((challenge) => ({
            id: String(challenge.id),
            cells: {
              title: (
                <Link
                  href={`/admin/challenges/${challenge.id}`}
                  className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4"
                >
                  {localized(locale, challenge).title}
                </Link>
              ),
              status: <Tag>{t(`challenges.status.${challenge.status}`)}</Tag>,
              reward: <Amount value={parseUsdt(challenge.reward)} />,
              starts: <LocalTime iso={challenge.starts_at} locale={locale} />,
              ends: <LocalTime iso={challenge.ends_at} locale={locale} />,
            },
          }))}
        />
      )}
    </>
  );
}
