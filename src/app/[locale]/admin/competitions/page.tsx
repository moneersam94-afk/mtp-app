import type { Metadata } from 'next';
import { Plus } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { Amount } from '@/components/ui/amount';
import { buttonStyles } from '@/components/ui/button-styles';
import { DataTable, Notice, Tag } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import { isAdminCompetitionStatus, loadAdminCompetitions } from '@/lib/admin/competitions';
import { localized } from '@/lib/challenges';
import { parseUsdt } from '@/lib/money';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/competitions'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('competitions.title') };
}

// Demo trading competitions (redesign step 9c-1): every value is the admin's, and the
// prizes come from the month's marketing budget (set on the challenges page).
export default async function Page({ params }: PageProps<'/[locale]/admin/competitions'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin' });
  const { competitions, failed } = await loadAdminCompetitions();

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">{t('competitions.title')}</h1>
        <Link href="/admin/competitions/new" className={buttonStyles()}>
          <Plus aria-hidden="true" className="size-5 shrink-0" />
          {t('competitions.new')}
        </Link>
      </div>
      <p className="text-muted-foreground">
        {t('competitions.lead')}{' '}
        <Link href="/admin/challenges" className="underline underline-offset-4">
          {t('competitions.budgetLink')}
        </Link>
      </p>

      {failed && <Notice kind="error" title={t('competitions.loadFailed')} />}
      {!failed && competitions.length === 0 && (
        <p className="text-muted-foreground">{t('competitions.empty')}</p>
      )}

      {competitions.length > 0 && (
        <DataTable
          caption={t('competitions.list')}
          columns={[
            { key: 'title', label: t('competitions.columns.title') },
            { key: 'status', label: t('competitions.columns.status') },
            { key: 'prizes', label: t('competitions.columns.prizes'), numeric: true },
            { key: 'entries', label: t('competitions.columns.entries'), numeric: true },
            { key: 'starts', label: t('competitions.columns.starts'), date: true },
            { key: 'ends', label: t('competitions.columns.ends'), date: true },
          ]}
          rows={competitions.map((competition) => ({
            id: String(competition.id),
            cells: {
              title: (
                <Link
                  href={`/admin/competitions/${competition.id}`}
                  className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4"
                >
                  {localized(locale, competition).title}
                </Link>
              ),
              status: isAdminCompetitionStatus(competition.status) ? (
                <Tag>{t(`competitions.status.${competition.status}`)}</Tag>
              ) : null,
              prizes: <Amount value={parseUsdt(competition.prize_total)} />,
              entries: <span className="tabular-nums">{competition.entries}</span>,
              starts: <LocalTime iso={competition.starts_at} locale={locale} />,
              ends: <LocalTime iso={competition.ends_at} locale={locale} />,
            },
          }))}
        />
      )}
    </>
  );
}
