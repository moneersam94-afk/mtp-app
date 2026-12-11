import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { ChallengeActions } from '@/components/admin/challenge-actions';
import { CancelPrize } from '@/components/admin/challenge-prizes';
import { ChallengeForm } from '@/components/admin/challenge-form';
import { ChallengeCard } from '@/components/challenges/challenge-card';
import { buttonStyles } from '@/components/ui/button-styles';
import { Amount } from '@/components/ui/amount';
import { DataTable, Notice, Tag } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import {
  loadAdminChallenges,
  loadChallengePrizes,
  loadDemoChallengeHold,
  previewOf,
} from '@/lib/admin/challenges';
import { localized } from '@/lib/challenges';
import { parseUsdt } from '@/lib/money';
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
  const [{ challenges, failed }, { prizes }, demoHold] = await Promise.all([
    loadAdminChallenges(id),
    loadChallengePrizes(id),
    loadDemoChallengeHold(),
  ]);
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
              <ChallengeCard locale={locale} challenge={previewOf(challenge)} demoHold={demoHold} />
            </div>
          </section>
          {challenge.status !== 'draft' && (
            <section aria-labelledby="winners-title" className="flex flex-col gap-3">
              <h2 id="winners-title" className="font-semibold">
                {t('challenges.prizes.title', { count: prizes.length })}
              </h2>
              {prizes.length === 0 ? (
                <p className="text-muted-foreground">{t('challenges.prizes.empty')}</p>
              ) : (
                <DataTable
                  caption={t('challenges.prizes.caption')}
                  columns={[
                    { key: 'user', label: t('challenges.prizes.columns.user') },
                    { key: 'amount', label: t('challenges.prizes.columns.amount'), numeric: true },
                    { key: 'status', label: t('challenges.prizes.columns.status') },
                    { key: 'when', label: t('challenges.prizes.columns.when'), date: true },
                    { key: 'action', label: t('challenges.prizes.columns.action') },
                  ]}
                  rows={prizes.map((prize) => ({
                    id: String(prize.id),
                    cells: {
                      user: <bdi dir="ltr">{prize.username ?? '—'}</bdi>,
                      amount: <Amount value={parseUsdt(prize.amount)} />,
                      status: (
                        <span className="inline-flex flex-col gap-1">
                          <Tag>{t(`challenges.prizes.status.${prize.status}`)}</Tag>
                          {prize.status === 'pending' && prize.expires_at && (
                            <span className="text-sm text-muted-foreground">
                              {t('challenges.prizes.until')}{' '}
                              <LocalTime iso={prize.expires_at} locale={locale} />
                            </span>
                          )}
                        </span>
                      ),
                      when: <LocalTime iso={prize.awarded_at} locale={locale} />,
                      action: prize.status === 'pending' ? <CancelPrize id={prize.id} /> : null,
                    },
                  }))}
                />
              )}
            </section>
          )}
          <ChallengeActions id={challenge.id} status={challenge.status} />
          {challenge.status === 'draft' && (
            <section aria-labelledby="edit-title" className="flex flex-col gap-3">
              <h2 id="edit-title" className="font-semibold">
                {t('challenges.edit')}
              </h2>
              <ChallengeForm challenge={challenge} editId={challenge.id} demoHold={demoHold} />
            </section>
          )}
        </>
      )}
    </>
  );
}
