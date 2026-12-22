import { ChevronRight, Crown, ShieldCheck, UserPlus, UserRound } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import QRCode from 'qrcode';

import { Amount } from '@/components/ui/amount';
import { Disclosure, EmptyState, Tag } from '@/components/ui/display';
import { InfoTip } from '@/components/ui/overlay';
import { CopyText } from '@/components/wallet/copy-text';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { parseUsdt } from '@/lib/money';
import { cn } from '@/lib/utils';

import { LocalDate } from './local-date';
import { ShareInvite } from './share-invite';

export type Team = {
  referral_code: string;
  rewards_on: boolean;
  team_rank: string;
  direct_total: number;
  direct_active: number;
  second_total: number;
  second_active: number;
  active_days: number;
};

export type Rank = {
  team_rank: string;
  direct_active: number;
  second_active: number;
  first_share: string;
  second_share: string;
};

export type Member = {
  short_name: string | null;
  joined_at: string;
  is_active: boolean;
  rewards: string;
};

export const rankNames = ['member', 'ambassador', 'gold_ambassador', 'partner'] as const;
type RankName = (typeof rankNames)[number];

function rankName(value: string): RankName {
  return (rankNames as readonly string[]).includes(value) ? (value as RankName) : 'member';
}

/** A bar on the brand card. The native element carries the value for screen readers. */
function HeroProgress({
  label,
  value,
  max,
  text,
}: {
  label: string;
  value: number;
  max: number;
  text: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap justify-between gap-x-4 text-sm">
        <span className="text-on-hero-secondary">{label}</span>
        <bdi dir="ltr" className="font-semibold tabular-nums">
          {text}
        </bdi>
      </div>
      <progress
        aria-label={label}
        value={Math.min(value, max)}
        max={max}
        className="h-2 w-full appearance-none overflow-hidden rounded-full bg-on-hero/25 [&::-moz-progress-bar]:bg-gold-shine [&::-webkit-progress-bar]:bg-on-hero/25 [&::-webkit-progress-value]:bg-gold-shine"
      >
        {text}
      </progress>
    </div>
  );
}

/** The rank now, on the brand card, and how far the next one is in active members. */
export async function RankCard({
  locale,
  team,
  ranks,
}: {
  locale: Locale;
  team: Team;
  ranks: Rank[];
}) {
  const t = await getTranslations({ locale, namespace: 'team.rank' });
  const shell = await getTranslations({ locale, namespace: 'shell' });
  const current = rankName(team.team_rank);
  const index = ranks.findIndex((rank) => rank.team_rank === current);
  const next = index >= 0 ? ranks[index + 1] : undefined;

  return (
    <div className="flex flex-col gap-2">
      <section
        aria-labelledby="rank-title"
        className="hero-card flex flex-col gap-5 rounded-2xl p-5 shadow-floating sm:p-6"
      >
        <div className="relative flex items-center gap-3">
          <span className="inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-on-hero/15">
            <Crown aria-hidden="true" className="size-6 text-gold-shine" />
          </span>
          <div className="flex min-w-0 flex-col">
            <h2 id="rank-title" className="text-sm text-on-hero-secondary">
              {t('label')}
            </h2>
            <p data-testid="team-rank" className="text-2xl font-semibold">
              {t(`names.${current}`)}
            </p>
          </div>
          <span className="ms-auto">
            <InfoTip label={shell('moreInfo')}>
              {t('activeNote', { days: team.active_days })}
            </InfoTip>
          </span>
        </div>
        {next ? (
          <div className="relative flex flex-col gap-3">
            <p className="font-semibold">
              {t('next', { rank: t(`names.${rankName(next.team_rank)}`) })}
            </p>
            <HeroProgress
              label={t('direct')}
              value={team.direct_active}
              max={Math.max(next.direct_active, 1)}
              text={t('count', { value: team.direct_active, max: next.direct_active })}
            />
            {next.second_active > 0 && (
              <HeroProgress
                label={t('second')}
                value={team.second_active}
                max={next.second_active}
                text={t('count', { value: team.second_active, max: next.second_active })}
              />
            )}
          </div>
        ) : (
          <p className="relative font-semibold">{t('top')}</p>
        )}
      </section>
    </div>
  );
}

/** The code, the link, sharing and the QR code of the link. */
export async function InviteCard({
  locale,
  code,
  url,
}: {
  locale: Locale;
  code: string;
  url: string;
}) {
  const t = await getTranslations({ locale, namespace: 'team.invite' });
  // Black on white with a quiet zone, the way every scanner reads it, whatever the theme.
  const qr = await QRCode.toString(url, { type: 'svg', errorCorrectionLevel: 'M', margin: 2 });

  return (
    <section aria-labelledby="invite-title" className="flex flex-col gap-4 rounded-2xl bg-card p-5">
      <h2 id="invite-title" className="text-lg font-semibold">
        {t('title')}
      </h2>
      <div className="flex flex-col gap-1">
        <span className="text-sm text-muted-foreground">{t('codeLabel')}</span>
        <p
          dir="ltr"
          data-testid="team-code"
          className="font-mono rounded-xl bg-muted p-3 text-center text-2xl font-semibold select-all"
        >
          {code}
        </p>
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-sm text-muted-foreground">{t('linkLabel')}</span>
        <p
          dir="ltr"
          data-testid="team-link"
          className="font-mono rounded-xl bg-muted p-3 text-center text-sm break-all select-all"
        >
          {url}
        </p>
      </div>
      <ShareInvite url={url} message={t('message')} label={t('share')} copied={t('shared')} />
      <div className="flex flex-wrap gap-3">
        <CopyText
          value={code}
          label={t('copyCode')}
          done={t('copied')}
          className="min-w-0 flex-1 basis-36"
        />
        <CopyText
          value={url}
          label={t('copyLink')}
          done={t('copied')}
          className="min-w-0 flex-1 basis-36"
        />
      </div>
      <div className="border-t border-border">
        <Disclosure summary={t('qr')}>
          {/* An SVG made here from the link; next/image adds nothing. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`data:image/svg+xml;utf8,${encodeURIComponent(qr)}`}
            alt={t('qrAlt')}
            width={200}
            height={200}
            className="mx-auto rounded-xl"
            data-testid="team-qr"
          />
        </Disclosure>
      </div>
    </section>
  );
}

/** What the team has earned the caller, from the ledger, by generation; each opens the history. */
export async function TeamRewards({
  locale,
  gen1,
  gen2,
}: {
  locale: Locale;
  gen1: string;
  gen2: string;
}) {
  const t = await getTranslations({ locale, namespace: 'team.rewards' });
  const money = await getTranslations({ locale, namespace: 'money' });
  const tiles = [
    { key: 'gen1', value: gen1, category: 'referral_reward_gen1' },
    { key: 'gen2', value: gen2, category: 'referral_reward_gen2' },
  ] as const;

  return (
    <section aria-labelledby="rewards-title" className="flex flex-col gap-3">
      <h2 id="rewards-title" className="text-lg font-semibold">
        {t('title')}
      </h2>
      <ul className="flex flex-wrap gap-3">
        {tiles.map(({ key, value, category }) => (
          <li key={key} className="flex min-w-0 flex-1 basis-36">
            <Link
              href={`/real/wallet/history?category=${category}`}
              className="flex min-h-touch flex-1 pressable flex-col gap-1 rounded-2xl bg-card p-4 hover:bg-muted"
            >
              <span className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
                {t(key)}
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 rtl:-scale-x-100" />
              </span>
              <span
                data-testid={`team-rewards-${key}`}
                className="flex flex-wrap items-baseline gap-x-1.5"
              >
                <Amount
                  value={parseUsdt(value)}
                  precision="short"
                  className="text-xl font-semibold"
                />
                <span className="text-sm text-muted-foreground">{money('unit')}</span>
              </span>
              <span className="sr-only">{t('history')}</span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="px-1 text-sm text-muted-foreground">{t('note')}</p>
    </section>
  );
}

/** The two generations, one at a time, newest first. Short names only, never balances. */
export async function TeamMembers({
  locale,
  team,
  generation,
  members,
  limit,
}: {
  locale: Locale;
  team: Team;
  generation: 1 | 2;
  members: Member[];
  limit: number;
}) {
  const t = await getTranslations({ locale, namespace: 'team.members' });
  const tabs = [
    { gen: 1, label: t('gen1'), total: team.direct_total, active: team.direct_active },
    { gen: 2, label: t('gen2'), total: team.second_total, active: team.second_active },
  ] as const;

  return (
    <section aria-labelledby="members-title" className="flex flex-col gap-3">
      <h2 id="members-title" className="text-lg font-semibold">
        {t('title')}
      </h2>
      <nav aria-label={t('nav')}>
        <ul className="flex flex-wrap rounded-xl bg-muted p-1">
          {tabs.map(({ gen, label, total, active }) => {
            const current = gen === generation;
            return (
              <li key={gen} className="flex flex-auto">
                <Link
                  href={gen === 1 ? '/account/team' : '/account/team?gen=2'}
                  scroll={false}
                  aria-current={current ? 'page' : undefined}
                  data-testid={`team-gen-${gen}`}
                  className={cn(
                    'flex min-h-touch flex-1 pressable flex-col items-center justify-center rounded-lg px-3 py-1 text-center text-sm font-semibold',
                    current
                      ? 'bg-card text-foreground shadow-floating'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <span>{label}</span>
                  <span className="text-xs font-normal text-muted-foreground">
                    {t('counts', { total, active })}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {members.length === 0 ? (
        <EmptyState
          icon={UserPlus}
          title={t('emptyTitle')}
          text={generation === 1 ? t('emptyFirst') : t('emptySecond')}
        />
      ) : (
        <ul
          data-testid="team-members"
          className="flex flex-col divide-y divide-border rounded-2xl bg-card px-4"
        >
          {members.map((member, i) => (
            <li
              key={`${member.joined_at}-${i}`}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3"
            >
              <span
                aria-hidden="true"
                className={cn(
                  'inline-flex size-10 shrink-0 items-center justify-center rounded-full font-semibold uppercase',
                  member.is_active ? 'bg-tint text-on-tint' : 'bg-muted text-muted-foreground',
                )}
              >
                {member.short_name ? (
                  member.short_name.slice(0, 1)
                ) : (
                  <UserRound className="size-5" />
                )}
              </span>
              <div className="flex min-w-0 grow basis-32 flex-col">
                <span className="font-semibold">
                  {member.short_name ? (
                    <bdi dir="ltr">{`${member.short_name}•••`}</bdi>
                  ) : (
                    t('noName')
                  )}
                </span>
                <span className="text-sm text-muted-foreground">
                  {t('joined')} <LocalDate iso={member.joined_at} locale={locale} />
                </span>
              </div>
              <div className="flex flex-col items-end gap-1">
                <Tag>
                  <span
                    aria-hidden="true"
                    className={cn(
                      'me-1.5 inline-block size-2 self-center rounded-full',
                      member.is_active ? 'bg-profit' : 'bg-input',
                    )}
                  />
                  {member.is_active ? t('active') : t('inactive')}
                </Tag>
                <span className="text-sm text-muted-foreground">
                  {t('earned')}{' '}
                  <Amount
                    value={parseUsdt(member.rewards)}
                    precision="short"
                    className="font-semibold text-foreground"
                  />
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {members.length >= limit && (
        <p className="px-1 text-sm text-muted-foreground">{t('more', { count: limit })}</p>
      )}
      <p className="flex gap-2 px-1 text-sm text-muted-foreground">
        <ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        {t('privacy')}
      </p>
    </section>
  );
}

/** The four ranks from the settings: what each needs and what it pays. */
export async function RankLadder({
  locale,
  ranks,
  current,
}: {
  locale: Locale;
  ranks: Rank[];
  current: string;
}) {
  const t = await getTranslations({ locale, namespace: 'team' });
  return (
    <section aria-labelledby="ladder-title" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id="ladder-title" className="text-lg font-semibold">
          {t('ladder.title')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('ladder.sharesNote')}</p>
      </div>
      <ol
        data-testid="team-ladder"
        className="flex flex-col divide-y divide-border rounded-2xl bg-card px-4"
      >
        {ranks.map((rank, i) => {
          const mine = rank.team_rank === rankName(current);
          const name = rankName(rank.team_rank);
          return (
            <li key={rank.team_rank} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
              <span
                aria-hidden="true"
                className={cn(
                  'inline-flex size-10 shrink-0 items-center justify-center rounded-full font-semibold tabular-nums',
                  mine ? 'bg-tint text-on-tint' : 'bg-muted text-muted-foreground',
                )}
              >
                {i + 1}
              </span>
              <div className="flex min-w-0 grow basis-40 flex-col">
                <span className="flex flex-wrap items-center gap-2 font-semibold">
                  {t(`rank.names.${name}`)}
                  {mine && <Tag>{t('ladder.you')}</Tag>}
                </span>
                <span className="text-sm text-muted-foreground">
                  {rank.direct_active === 0 && rank.second_active === 0
                    ? t('ladder.registered')
                    : rank.second_active === 0
                      ? t('ladder.direct', { count: rank.direct_active })
                      : t('ladder.both', {
                          direct: rank.direct_active,
                          second: rank.second_active,
                        })}
                </span>
                <dl className="mt-2 flex flex-wrap gap-2">
                  {(
                    [
                      ['first', rank.first_share],
                      ['second', rank.second_share],
                    ] as const
                  ).map(([generation, share]) => (
                    <div
                      key={generation}
                      className="flex max-w-full flex-wrap items-baseline gap-x-1 rounded-lg bg-muted px-2 py-1 text-sm"
                    >
                      <dt className="text-xs text-muted-foreground">{t(`ladder.${generation}`)}</dt>
                      <dd className="font-display font-semibold tabular-nums">
                        <bdi dir="ltr">{share}%</bdi>
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** The promotion rules, next to the link they apply to. */
export async function PromotionRules({ locale }: { locale: Locale }) {
  const t = await getTranslations({ locale, namespace: 'team.rules' });
  return (
    <section aria-labelledby="rules-title" className="flex flex-col gap-3 rounded-2xl bg-card p-5">
      <h2 id="rules-title" className="flex items-center gap-2 text-lg font-semibold">
        <ShieldCheck aria-hidden="true" className="size-5 shrink-0 text-primary" />
        {t('title')}
      </h2>
      <ul className="flex list-disc flex-col gap-2 ps-5 text-muted-foreground">
        <li>{t('r1')}</li>
        <li>{t('r2')}</li>
        <li>{t('r3')}</li>
      </ul>
    </section>
  );
}
