import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { ChallengeForm } from '@/components/admin/challenge-form';
import { Notice } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import { loadAdminChallenges, loadDemoChallengeHold } from '@/lib/admin/challenges';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/challenges/new'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('challenges.new') };
}

// ?copy=<id> starts from an earlier challenge's texts, tasks and prize.
export default async function Page({
  params,
  searchParams,
}: PageProps<'/[locale]/admin/challenges/new'>) {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  const copy = Number((await searchParams).copy);
  // Reading one challenge, or none, still checks the permission.
  const [{ challenges, failed }, demoHold] = await Promise.all([
    loadAdminChallenges(Number.isInteger(copy) && copy > 0 ? copy : 0),
    loadDemoChallengeHold(),
  ]);
  const source = challenges[0];

  return (
    <>
      <Link
        href="/admin/challenges"
        className="inline-flex min-h-11 items-center underline underline-offset-4"
      >
        {t('challenges.back')}
      </Link>
      <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">
        {source ? t('challenges.copyTitle') : t('challenges.new')}
      </h1>
      {failed ? (
        <Notice kind="error" title={t('challenges.loadFailed')} />
      ) : (
        <ChallengeForm demoHold={demoHold} {...(source && { challenge: source })} />
      )}
    </>
  );
}
