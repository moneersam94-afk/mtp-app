import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { RewardActions } from '@/components/admin/level-actions';
import { LevelSettingsForm, type FieldGroup } from '@/components/admin/level-settings-form';
import { Notice, Tag } from '@/components/ui/display';
import { Amount } from '@/components/ui/amount';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import {
  LEVELS,
  LEVEL_FIELDS,
  LEVEL_RULES,
  RANKS,
  RANK_FIELDS,
  RANK_RULES,
  REFERRAL_KEYS,
} from '@/lib/admin/level-settings';
import { REWARD_FILTERS, loadLevelsAdmin, readRewardFilter } from '@/lib/admin/levels';
import { parseUsdt } from '@/lib/money';
import { readLocale } from '@/lib/read-locale';

type Props = PageProps<'/[locale]/admin/levels'>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('levels.title') };
}

type Loose = { (key: string): string; has(key: string): boolean };

// Levels, ranks and the referral values (task 2.1 part D2). Every change goes through
// set_settings, which checks the permission, the range and a fresh code again.
export default async function Page({ params, searchParams }: Props) {
  const locale = await readLocale(params);
  const filter = readRewardFilter((await searchParams).status);
  const t = await getTranslations({ locale, namespace: 'admin.levels' });
  const loose = t as unknown as Loose;
  const { rows, rewards, failed, rewardsFailed } = await loadLevelsAdmin(filter);

  const levelGroups: FieldGroup[] = [
    ...LEVELS.map((level) => ({
      title: t(`levelNames.${level}`),
      keys: LEVEL_FIELDS.map((field) => `levels.${level}.${field}`),
    })),
    { title: t('levelRules'), keys: [...LEVEL_RULES] },
  ];
  const rankGroups: FieldGroup[] = [
    ...RANKS.map((rank) => ({
      title: t(`rankNames.${rank}`),
      keys: RANK_FIELDS.map((field) => `ranks.${rank}.${field}`),
    })),
    { title: t('rankRules'), keys: [...RANK_RULES] },
  ];
  const referralGroups: FieldGroup[] = [{ title: t('referral.group'), keys: [...REFERRAL_KEYS] }];
  const filters = [null, ...REWARD_FILTERS] as const;

  return (
    <>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <p className="text-muted-foreground">{t('intro')}</p>
      {failed ? (
        <Notice kind="error" title={t('loadFailed')} />
      ) : (
        <>
          <Card id="levels" title={t('levelsTitle')} intro={t('levelsIntro')}>
            <LevelSettingsForm rows={rows} groups={levelGroups} testId="levels-form" />
          </Card>
          <Card id="ranks" title={t('ranksTitle')} intro={t('ranksIntro')}>
            <LevelSettingsForm rows={rows} groups={rankGroups} testId="ranks-form" />
          </Card>
          <Card id="referral" title={t('referral.title')} intro={t('referral.intro')}>
            <LevelSettingsForm rows={rows} groups={referralGroups} testId="referral-form" />
            <Link
              href="/admin/challenges"
              className="inline-flex min-h-11 items-center self-start underline underline-offset-4"
            >
              {t('referral.budgetLink')}
            </Link>
          </Card>
          <Card id="rewards" title={t('rewards.title')} intro={t('rewards.intro')}>
            <nav aria-label={t('rewards.filters')} className="flex flex-wrap gap-2">
              {filters.map((option) => (
                <Link
                  key={option ?? 'open'}
                  href={
                    option
                      ? { pathname: '/admin/levels', query: { status: option } }
                      : '/admin/levels'
                  }
                  aria-current={option === filter ? 'page' : undefined}
                  className={`inline-flex min-h-11 items-center rounded-md px-3 underline-offset-4 ${
                    option === filter ? 'bg-muted font-semibold' : 'underline'
                  }`}
                >
                  {t(`rewards.filter.${option ?? 'open'}`)}
                </Link>
              ))}
            </nav>
            {rewardsFailed ? (
              <Notice kind="error" title={t('loadFailed')} />
            ) : rewards.length === 0 ? (
              <p className="text-muted-foreground" data-testid="rewards-empty">
                {t('rewards.empty')}
              </p>
            ) : (
              <ul className="divide-y" data-testid="rewards-list">
                {rewards.map((reward) => (
                  <li
                    key={reward.id}
                    className="flex flex-col gap-2 py-4"
                    data-testid="reward"
                    data-id={reward.id}
                    data-status={reward.status}
                  >
                    <p className="flex flex-wrap items-center gap-x-4 gap-y-1">
                      <Amount value={parseUsdt(reward.amount)} />
                      <Tag>
                        {loose.has(`rewards.status.${reward.status}`)
                          ? loose(`rewards.status.${reward.status}`)
                          : reward.status}
                      </Tag>
                    </p>
                    <p>
                      {t('rewards.referee')}{' '}
                      <Link
                        href={`/admin/subscribers/${reward.referee_id}`}
                        className="underline underline-offset-4"
                      >
                        <bdi>{reward.referee_email}</bdi>
                      </Link>
                      {' · '}
                      {t('rewards.referrer')}{' '}
                      <Link
                        href={`/admin/subscribers/${reward.referrer_id}`}
                        className="underline underline-offset-4"
                      >
                        <bdi>{reward.referrer_email}</bdi>
                      </Link>
                    </p>
                    {reward.flags.length > 0 && (
                      <p className="flex flex-wrap gap-2" data-testid="reward-flags">
                        {reward.flags.map((flag) => (
                          <Tag key={flag}>
                            {loose.has(`rewards.flags.${flag}`)
                              ? loose(`rewards.flags.${flag}`)
                              : flag}
                          </Tag>
                        ))}
                      </p>
                    )}
                    {reward.unpaid_reason && (
                      <p className="text-sm text-muted-foreground">
                        {t('rewards.unpaidReason')}:{' '}
                        {loose.has(`rewards.unpaid.${reward.unpaid_reason}`)
                          ? loose(`rewards.unpaid.${reward.unpaid_reason}`)
                          : reward.unpaid_reason}
                      </p>
                    )}
                    {reward.release_at && (
                      <p className="text-sm text-muted-foreground">
                        {t('rewards.releaseAt')}{' '}
                        <LocalTime iso={reward.release_at} locale={locale} />
                      </p>
                    )}
                    {(reward.status === 'review' || reward.status === 'held') && (
                      <RewardActions id={reward.id} status={reward.status} />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </>
  );
}

function Card({
  id,
  title,
  intro,
  children,
}: {
  id: string;
  title: string;
  intro: string;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-labelledby={`levels-${id}`}
      className="flex flex-col gap-4 rounded-2xl bg-card p-5"
      data-testid={`levels-section-${id}`}
    >
      <h2 id={`levels-${id}`} className="text-lg font-semibold">
        {title}
      </h2>
      <p className="text-muted-foreground">{intro}</p>
      {children}
    </section>
  );
}
