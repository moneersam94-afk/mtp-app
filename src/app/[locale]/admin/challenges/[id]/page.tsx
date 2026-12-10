import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { ChallengeActions } from '@/components/admin/challenge-actions';
import { ChallengeForm } from '@/components/admin/challenge-form';
import { ChallengeCard } from '@/components/challenges/challenge-card';
import { buttonStyles } from '@/components/ui/button-styles';
import { Notice, Tag } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import { loadAdminChallenges, previewOf } from '@/lib/admin/challenges';
import { localized } from '@/lib/challenges';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/challenges/[id]'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('challenges.title') };
}

// A draft is edited here; a published challenge only changes status. Both show the user's card.
export default async function Page({ params }: PageProps<'/[locale]/admin/challenges/[id]'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin' });
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const { challenges, failed } = await loadAdminChallenges(id);
  const challenge = challenges[0];
  if (!failed && !challenge) notFound();

  return (
    <>
      <Link
        href="/admin/challenges"
        className="inline-flex min-h-11 items-center underline underline-offset-4"
      >
        {t('challenges.back')}
      </Link>
      {failed || !challenge ? (
        <Notice kind="error" title={t('challenges.loadFailed')} />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold">
              {localized(locale, challenge).title}
              <Tag>{t(`challenges.status.${challenge.status}`)}</Tag>
            </h1>
            <Link
              href={`/admin/challenges/new?copy=${challenge.id}`}
              className={buttonStyles({ variant: 'secondary' })}
            >
              {t('challenges.copy')}
            </Link>
          </div>
          <section aria-labelledby="preview-title" className="flex flex-col gap-3">
            <h2 id="preview-title" className="font-semibold">
              {t('challenges.preview')}
            </h2>
            <div className="max-w-md">
              <ChallengeCard locale={locale} challenge={previewOf(challenge)} />
            </div>
          </section>
          <ChallengeActions id={challenge.id} status={challenge.status} />
          {challenge.status === 'draft' && (
            <section aria-labelledby="edit-title" className="flex flex-col gap-3">
              <h2 id="edit-title" className="font-semibold">
                {t('challenges.edit')}
              </h2>
              <ChallengeForm challenge={challenge} editId={challenge.id} />
            </section>
          )}
        </>
      )}
    </>
  );
}
