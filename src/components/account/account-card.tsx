import { BadgeCheck, Crown, Gauge, UsersRound } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import type { AccountSummary } from '@/lib/account-summary';

import { Avatar } from './avatar';
import { RowIcon } from './settings-nav';
import { SettingsLink } from './settings-link';

const levels = ['bronze', 'silver', 'gold', 'platinum', 'diamond'] as const;
const ranks = ['member', 'ambassador', 'gold_ambassador', 'partner'] as const;

/** Each level's own metal; the name next to it says the same in words. */
const levelColor: Record<(typeof levels)[number], string> = {
  bronze: 'text-level-bronze',
  silver: 'text-level-silver',
  gold: 'text-level-gold',
  platinum: 'text-level-platinum',
  diamond: 'text-level-diamond',
};

const known = <T extends string>(list: readonly T[], value: string | null): T | null =>
  value && (list as readonly string[]).includes(value) ? (value as T) : null;

/**
 * Who is signed in, on the brand card at the top of the account screen: the picture, the
 * name and whether the identity is verified. Under it, the level and the team rank, each a
 * way to its own screen.
 */
export async function AccountCard({
  locale,
  summary,
}: {
  locale: Locale;
  summary: AccountSummary;
}) {
  const t = await getTranslations({ locale });
  const { profile, kyc } = summary;
  const level = known(levels, summary.level);
  const rank = known(ranks, summary.teamRank);

  return (
    <div className="flex flex-col gap-6 lg:flex-row lg:items-stretch">
      <section
        aria-labelledby="account-card-name"
        className="hero-card flex min-w-0 flex-1 flex-wrap items-center gap-4 rounded-2xl p-5 shadow-floating sm:p-6"
        data-testid="account-card"
      >
        <Avatar
          username={profile?.username ?? null}
          url={profile?.avatarUrl ?? null}
          size="lg"
          className="relative size-16 text-xl ring-2 ring-on-hero/40"
        />
        <div className="relative flex min-w-0 grow basis-40 flex-col gap-1">
          <h2 id="account-card-name" className="truncate text-2xl font-semibold">
            {profile?.username ? <bdi dir="ltr">@{profile.username}</bdi> : t('shell.account')}
          </h2>
          {kyc && (
            <p className="flex items-center gap-1.5 text-on-hero-secondary">
              {kyc === 'approved' ? (
                <BadgeCheck aria-hidden="true" className="size-5 shrink-0 text-gold-shine" />
              ) : null}
              {t('shell.menu.verification')}: {t(`identity.status.${kyc}`)}
            </p>
          )}
        </div>
        <Link
          href="/account/settings/profile"
          className="relative inline-flex min-h-touch pressable items-center rounded-full bg-on-hero/15 px-4 font-semibold -outline-offset-2 hover:bg-on-hero/25"
        >
          {t('accountHub.editProfile')}
        </Link>
      </section>

      {(level || rank) && (
        <section
          aria-labelledby="account-standing"
          className="flex flex-col gap-2 lg:w-80 lg:shrink-0"
        >
          <h2 id="account-standing" className="px-1 text-sm font-semibold text-muted-foreground">
            {t('accountHub.groups.standing')}
          </h2>
          <div className="flex flex-col divide-y rounded-xl bg-card px-4">
            {level && (
              <SettingsLink
                href="/account/levels"
                icon={<RowIcon icon={Gauge} />}
                label={t('accountHub.level')}
                value={
                  <span className="inline-flex items-center gap-1.5">
                    <Crown aria-hidden="true" className={`size-4 shrink-0 ${levelColor[level]}`} />
                    {t(`trades.limits.levels.${level}`)}
                  </span>
                }
                testId="account-level"
              />
            )}
            {rank && (
              <SettingsLink
                href="/account/team"
                icon={<RowIcon icon={UsersRound} />}
                label={t('accountHub.rank')}
                value={t(`team.rank.names.${rank}`)}
                testId="account-rank"
              />
            )}
          </div>
        </section>
      )}
    </div>
  );
}
