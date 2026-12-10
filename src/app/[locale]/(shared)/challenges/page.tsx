import { Trophy } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { cookies } from 'next/headers';

import { ChallengeCard } from '@/components/challenges/challenge-card';
import { screenMetadata } from '@/components/shell/placeholder-screen';
import { EmptyState, Notice } from '@/components/ui/display';
import type { ChallengePrizeView, ChallengeView } from '@/lib/challenges';
import { parseSpace, SPACE_COOKIE } from '@/lib/preferences';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';

export const generateMetadata = screenMetadata('challenges');

const groups = ['active', 'upcoming', 'paused', 'ended'] as const;

// The challenges the caller can take part in, with progress counted by the database from
// what happened inside each challenge's window (get_my_challenges).
export default async function Page({ params }: PageProps<'/[locale]/challenges'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'challenges' });
  const space = parseSpace((await cookies()).get(SPACE_COOKIE)?.value);
  const supabase = await supabaseServer();
  const [{ data, error }, { data: prizeRows }] = await Promise.all([
    supabase.rpc('get_my_challenges'),
    supabase.rpc('get_my_challenge_prizes'),
  ]);
  const challenges = (data ?? []) as unknown as ChallengeView[];
  const prizes = new Map(
    ((prizeRows ?? []) as ChallengePrizeView[]).map((prize) => [prize.challenge_id, prize]),
  );

  return (
    <>
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      {error ? (
        <Notice kind="error" title={t('error')} />
      ) : (
        <div className="flex rise-stagger flex-col gap-6">
          {space === 'demo' && <Notice title={t('demoNote')} />}
          {challenges.length === 0 ? (
            <EmptyState icon={Trophy} title={t('emptyTitle')} text={t('emptyText')} />
          ) : (
            groups.map((group) => {
              const rows = challenges.filter((challenge) => challenge.state === group);
              if (rows.length === 0) return null;
              return (
                <section
                  key={group}
                  aria-labelledby={`group-${group}`}
                  className="flex flex-col gap-3"
                >
                  <h2 id={`group-${group}`} className="text-lg font-semibold">
                    {t(`groups.${group}`)}
                  </h2>
                  {rows.map((challenge) => (
                    <ChallengeCard
                      key={challenge.id}
                      locale={locale}
                      challenge={challenge}
                      prize={prizes.get(challenge.id)}
                    />
                  ))}
                </section>
              );
            })
          )}
          <p className="px-1 text-sm text-muted-foreground">{t('rules')}</p>
        </div>
      )}
    </>
  );
}
