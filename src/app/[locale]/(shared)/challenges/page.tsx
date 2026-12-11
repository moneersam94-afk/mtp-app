import { ChevronRight, Trophy } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { cookies } from 'next/headers';

import { ChallengeCard } from '@/components/challenges/challenge-card';
import { screenMetadata } from '@/components/shell/placeholder-screen';
import { EmptyState, Notice } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import { readDemoHold, type ChallengePrizeView, type ChallengeView } from '@/lib/challenges';
import { screens } from '@/lib/navigation';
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
  const [{ data, error }, { data: prizeRows }, { data: rules }] = await Promise.all([
    supabase.rpc('get_my_challenges'),
    supabase.rpc('get_my_challenge_prizes'),
    supabase.rpc('get_demo_challenge_rules'),
  ]);
  const demoHold = readDemoHold(rules);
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
          {space === 'demo' && (
            // The demo trading competition has its own screen (step 9c-1).
            <Link
              href={screens.demoCompetition}
              className="flex min-h-touch pressable items-center gap-3 rounded-2xl bg-card px-4 py-3"
              data-testid="competition-link"
            >
              <Trophy aria-hidden="true" className="size-5 shrink-0 text-primary" />
              <span className="flex-1 font-semibold">{t('competitionLink')}</span>
              <ChevronRight aria-hidden="true" className="size-5 shrink-0 rtl:rotate-180" />
            </Link>
          )}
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
                      demoHold={demoHold}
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
