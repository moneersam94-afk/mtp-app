import { getTranslations } from 'next-intl/server';
import { cookies, headers } from 'next/headers';

import { MonthlyBoard } from '@/components/boards/monthly-board';
import { screenMetadata } from '@/components/shell/placeholder-screen';
import {
  InviteCard,
  PromotionRules,
  RankCard,
  RankLadder,
  TeamMembers,
  TeamRewards,
  type Member,
  type Rank,
  type Team,
} from '@/components/team/team-sections';
import { Notice } from '@/components/ui/display';
import { readLocale } from '@/lib/read-locale';
import { parseSpace, SPACE_COOKIE } from '@/lib/preferences';
import { supabaseServer } from '@/lib/supabase/server';

export const generateMetadata = screenMetadata('team');

const MEMBERS = 100;

/** The address of this site as the visitor reached it, for the invitation link. */
async function siteOrigin() {
  const list = await headers();
  const host = list.get('x-forwarded-host') ?? list.get('host') ?? 'localhost:3000';
  const protocol =
    list.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https');
  return `${protocol}://${host}`;
}

// The team is the account's, the same in both spaces. Every number comes from the database:
// the code, the counts and the members (get_my_team*), the rewards from the ledger.
export default async function Page({ params, searchParams }: PageProps<'/[locale]/account/team'>) {
  const locale = await readLocale(params);
  const query = await searchParams;
  const generation = query.gen === '2' ? 2 : 1;
  // The referral champions of this month, or of the last one (redesign step 9c-2).
  const lastMonth = query.champions === 'last';
  const t = await getTranslations({ locale, namespace: 'team' });
  const space = parseSpace((await cookies()).get(SPACE_COOKIE)?.value);
  const supabase = await supabaseServer();

  const [team, ranks, stats, members] = await Promise.all([
    supabase.rpc('get_my_team'),
    supabase.rpc('get_team_ranks'),
    supabase.rpc('get_my_wallet_stats'),
    supabase.rpc('get_my_team_members', { p_generation: generation, p_limit: MEMBERS }),
  ]);
  const mine = team.data?.[0] as Team | undefined;
  const totals = stats.data?.[0];
  const failed = team.error || ranks.error || stats.error || members.error || !mine || !totals;

  const url = mine
    ? `${await siteOrigin()}${locale === 'en' ? '/en' : ''}/sign-up?ref=${mine.referral_code}`
    : '';

  return (
    <>
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      {failed ? (
        <Notice kind="error" title={t('error')} />
      ) : (
        // Wide screens: rank, invite and rewards on one side; the team and the rules on the other.
        <div
          data-wide
          className="grid rise-stagger grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start"
        >
          {space === 'demo' && (
            <div className="lg:col-span-2">
              <Notice title={t('demoNote')} />
            </div>
          )}
          {!mine.rewards_on && (
            <div className="lg:col-span-2">
              <Notice title={t('notOn')} />
            </div>
          )}
          <div className="flex min-w-0 flex-col gap-6">
            <RankCard locale={locale} team={mine} ranks={(ranks.data ?? []) as Rank[]} />
            <InviteCard locale={locale} code={mine.referral_code} url={url} />
            <TeamRewards
              locale={locale}
              gen1={totals.referral_rewards_gen1}
              gen2={totals.referral_rewards_gen2}
            />
            <MonthlyBoard
              locale={locale}
              kind="referral"
              previous={lastMonth}
              href="/account/team"
            />
          </div>
          <div className="flex min-w-0 flex-col gap-6">
            <TeamMembers
              locale={locale}
              team={mine}
              generation={generation}
              members={(members.data ?? []) as Member[]}
              limit={MEMBERS}
            />
            <RankLadder
              locale={locale}
              ranks={(ranks.data ?? []) as Rank[]}
              current={mine.team_rank}
            />
            <PromotionRules locale={locale} />
          </div>
        </div>
      )}
    </>
  );
}
