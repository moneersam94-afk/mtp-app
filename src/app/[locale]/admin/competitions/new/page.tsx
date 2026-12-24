import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { CompetitionForm } from '@/components/admin/competition-form';
import { Notice } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import { loadAdminCompetitions } from '@/lib/admin/competitions';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/competitions/new'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('competitions.new') };
}

// ?copy=<id> starts from an earlier competition's texts, values and prizes.
export default async function Page({
  params,
  searchParams,
}: PageProps<'/[locale]/admin/competitions/new'>) {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  const copy = Number((await searchParams).copy);
  // Reading one competition, or none, still checks the permission.
  const { competitions, failed } = await loadAdminCompetitions(
    Number.isInteger(copy) && copy > 0 ? copy : 0,
  );
  const source = competitions[0];

  return (
    <>
      <Link
        href="/admin/competitions"
        className="inline-flex min-h-11 items-center underline underline-offset-4"
      >
        {t('competitions.back')}
      </Link>
      <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">
        {source ? t('competitions.copyTitle') : t('competitions.new')}
      </h1>
      {failed ? (
        <Notice kind="error" title={t('competitions.loadFailed')} />
      ) : (
        <CompetitionForm {...(source && { competition: source })} />
      )}
    </>
  );
}
