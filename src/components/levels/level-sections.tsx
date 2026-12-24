import { Crown, UsersRound } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { SettingsLink } from '@/components/account/settings-link';
import { RowIcon } from '@/components/account/settings-nav';
import type { TradingLimits } from '@/components/trades/types';
import { Amount } from '@/components/ui/amount';
import { Disclosure, Tag } from '@/components/ui/display';
import { InfoTip } from '@/components/ui/overlay';
import type { Locale } from '@/i18n/routing';
import { parseUsdt } from '@/lib/money';
import { cn } from '@/lib/utils';

import { knownLevel, levelMetal, type LevelRow, type LevelRules } from './levels';

/**
 * The account's level on the brand card: this week's trades, and the fee and limit joining
 * would use now. Every number comes from get_my_trading_limits, the same the join uses.
 * Nothing here points at a higher level or at depositing (no progress toward the next one).
 */
export async function LevelHero({ locale, limits }: { locale: Locale; limits: TradingLimits }) {
  const t = await getTranslations({ locale });
  const level = knownLevel(limits.level);
  const total = limits.weekly_trades;
  const used = Math.min(limits.used_this_week, total ?? limits.used_this_week);

  return (
    <section
      aria-labelledby="level-title"
      data-testid="level-hero"
      className="hero-card flex flex-col gap-5 rounded-2xl p-5 shadow-floating sm:p-6"
    >
      <div className="relative flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <h2 id="level-title" className="text-sm text-on-hero-secondary">
            {t('levelsPage.current')}
          </h2>
          <span className="-my-3">
            <InfoTip label={t('shell.moreInfo')}>{t('trades.limits.feeNote')}</InfoTip>
          </span>
        </div>
        <p className="flex items-center gap-2 text-2xl font-semibold">
          {level && (
            <span
              aria-hidden="true"
              className={cn(
                'inline-flex size-10 shrink-0 items-center justify-center rounded-full shadow-floating',
                levelMetal[level],
              )}
            >
              <Crown className="size-5" />
            </span>
          )}
          <span data-testid="level-name">
            {level ? t(`trades.limits.levels.${level}`) : limits.level}
          </span>
        </p>
      </div>

      <div className="relative flex flex-col gap-2">
        <p className="flex flex-wrap items-baseline gap-x-3">
          <bdi dir="ltr" data-testid="level-used" className="text-2xl font-semibold tabular-nums">
            {total === null ? '∞' : `${used}/${total}`}
          </bdi>
          <span className="text-on-hero-secondary">
            {total === null ? t('trades.limits.unlimitedCaption') : t('levelsPage.usedCaption')}
          </span>
        </p>
        {total !== null && total > 0 && (
          // One mark per trade of the week; the number above says the same in words.
          <div aria-hidden="true" className="flex gap-1">
            {Array.from({ length: total }, (_, index) => (
              <span
                key={index}
                className={cn(
                  'h-1.5 flex-1 rounded-full',
                  index < used ? 'bg-on-hero' : 'bg-on-hero/25',
                )}
              />
            ))}
          </div>
        )}
        <p className="text-sm text-on-hero-secondary">{t('trades.limits.quotaReset')}</p>
      </div>

      <dl className="relative flex flex-wrap gap-x-6 gap-y-3 text-sm">
        <div className="flex min-w-0 grow basis-32 flex-col">
          <dt className="text-on-hero-secondary">{t('trades.limits.fee')}</dt>
          <dd className="font-semibold">
            <bdi className="tabular-nums" data-testid="level-fee">
              {`${limits.performance_fee}%`}
            </bdi>
          </dd>
        </div>
        <div className="flex min-w-0 grow basis-32 flex-col">
          <dt className="text-on-hero-secondary">{t('trades.limits.levelCap')}</dt>
          <dd className="font-semibold wrap-anywhere">
            {limits.level_trade_cap === null ? (
              t('trades.limits.noLevelCap')
            ) : (
              <>
                <Amount value={parseUsdt(limits.level_trade_cap)} precision="short" />{' '}
                {t('money.unit')}
              </>
            )}
          </dd>
        </div>
      </dl>
    </section>
  );
}

/** One value of the ladder: the owner's number, "unlimited" in words, or "set later". */
async function LadderValue({
  locale,
  label,
  value,
  kind,
}: {
  locale: Locale;
  label: string;
  value: string | null;
  kind: 'count' | 'percent' | 'usdt';
}) {
  const t = await getTranslations({ locale });
  let shown;
  if (value === null) {
    shown = <span className="text-muted-foreground">{t('levelsPage.ladder.later')}</span>;
  } else if (value === 'unlimited') {
    shown = kind === 'usdt' ? t('trades.limits.noLevelCap') : t('levelsPage.ladder.unlimited');
  } else if (kind === 'percent') {
    shown = <bdi className="tabular-nums">{`${value}%`}</bdi>;
  } else if (kind === 'usdt') {
    shown = (
      <>
        <Amount value={parseUsdt(value)} precision="short" /> {t('money.unit')}
      </>
    );
  } else {
    shown = <bdi className="tabular-nums">{value}</bdi>;
  }

  return (
    <div className="flex min-w-0 grow basis-24 flex-col">
      {/* On wide screens the table's header names the column. */}
      <dt className="text-sm text-muted-foreground md:sr-only">{label}</dt>
      <dd className="font-semibold wrap-anywhere">{shown}</dd>
    </div>
  );
}

/** The five levels from the settings, lowest first, with the account's own marked. */
export async function LevelLadder({
  locale,
  table,
  current,
}: {
  locale: Locale;
  table: LevelRow[];
  current: string;
}) {
  const t = await getTranslations({ locale });
  return (
    <section aria-labelledby="level-ladder-title" className="flex flex-col gap-3">
      <h2 id="level-ladder-title" className="text-lg font-semibold">
        {t('levelsPage.ladder.title')}
      </h2>
      {/* Wide screens read it as a comparison table; phones keep one card per level. */}
      <div className="flex flex-col rounded-2xl bg-card px-4">
        <div
          aria-hidden="true"
          className="hidden gap-4 border-b py-3 text-sm text-muted-foreground md:grid md:grid-cols-5"
        >
          <span className="col-span-2">{t('levelsPage.ladder.level')}</span>
          <span>{t('levelsPage.ladder.trades')}</span>
          <span>{t('levelsPage.ladder.fee')}</span>
          <span>{t('levelsPage.ladder.cap')}</span>
        </div>
        <ol data-testid="level-ladder" className="flex flex-col divide-y divide-border">
          {table.map((row) => {
            const level = knownLevel(row.level);
            const mine = row.level === current;
            const starts = row.min_capital;
            return (
              <li
                key={row.level}
                data-level={row.level}
                aria-current={mine ? 'true' : undefined}
                className="flex flex-col gap-3 py-4 md:grid md:grid-cols-5 md:items-center md:gap-4"
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 md:col-span-2">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'inline-flex size-10 shrink-0 items-center justify-center rounded-full',
                      level ? levelMetal[level] : 'bg-muted',
                      mine && 'ring-2 ring-primary ring-offset-2 ring-offset-card',
                    )}
                  >
                    {level && <Crown className="size-5" />}
                  </span>
                  <div className="flex min-w-0 grow basis-40 flex-col">
                    <span className="flex flex-wrap items-center gap-2 font-semibold">
                      {level ? t(`trades.limits.levels.${level}`) : row.level}
                      {mine && <Tag>{t('levelsPage.ladder.you')}</Tag>}
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {starts === null ? (
                        t('levelsPage.ladder.startsLater')
                      ) : Number(starts) === 0 ? (
                        t('levelsPage.ladder.fromStart')
                      ) : (
                        <>
                          {t('levelsPage.ladder.startsAt')}{' '}
                          <Amount value={parseUsdt(starts)} precision="short" /> {t('money.unit')}
                        </>
                      )}
                    </span>
                  </div>
                </div>
                <dl className="flex flex-wrap gap-x-4 gap-y-2 ps-13 md:col-span-3 md:grid md:grid-cols-3 md:gap-4 md:ps-0">
                  <LadderValue
                    locale={locale}
                    label={t('levelsPage.ladder.trades')}
                    value={row.weekly_trades}
                    kind="count"
                  />
                  <LadderValue
                    locale={locale}
                    label={t('levelsPage.ladder.fee')}
                    value={row.performance_fee}
                    kind="percent"
                  />
                  <LadderValue
                    locale={locale}
                    label={t('levelsPage.ladder.cap')}
                    value={row.trade_cap}
                    kind="usdt"
                  />
                </dl>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

/** How an account moves between levels, with the periods read from the settings. */
export async function LevelRulesCard({ locale, rules }: { locale: Locale; rules: LevelRules }) {
  const t = await getTranslations({ locale });
  return (
    <section data-testid="level-rules" className="rounded-2xl bg-card px-5">
      <Disclosure summary={t('levelsPage.rules.title')}>
        <ul className="flex list-disc flex-col gap-2 ps-5">
          <li>
            {rules.average_days === null
              ? t('levelsPage.rules.capitalPlain')
              : t('levelsPage.rules.capital', { days: rules.average_days })}
          </li>
          <li>{t('levelsPage.rules.up')}</li>
          <li>
            {rules.downgrade_days === null
              ? t('levelsPage.rules.downPlain')
              : rules.notice_days === null
                ? t('levelsPage.rules.down', { days: rules.downgrade_days })
                : t('levelsPage.rules.downNotice', {
                    days: rules.downgrade_days,
                    notice: rules.notice_days,
                  })}
          </li>
          <li>{t('trades.limits.quotaReset')}</li>
        </ul>
      </Disclosure>
    </section>
  );
}

const ranks = ['member', 'ambassador', 'gold_ambassador', 'partner'] as const;

/** The team rank, in one line that leads to the Team screen, which holds its own ladder. */
export async function TeamRankLink({ locale, rank }: { locale: Locale; rank: string | null }) {
  const t = await getTranslations({ locale });
  const known = ranks.find((name) => name === rank);
  return (
    <section aria-labelledby="level-rank-title" className="flex flex-col gap-2">
      <h2 id="level-rank-title" className="flex items-center ps-1 text-sm text-muted-foreground">
        {t('levelsPage.rank.title')}
        <span className="-my-3">
          <InfoTip label={t('shell.moreInfo')}>{t('levelsPage.rank.note')}</InfoTip>
        </span>
      </h2>
      <div className="rounded-2xl bg-card px-4">
        <SettingsLink
          href="/account/team"
          icon={<RowIcon icon={UsersRound} />}
          label={t('team.rank.label')}
          value={known ? t(`team.rank.names.${known}`) : undefined}
          testId="level-team-rank"
        />
      </div>
    </section>
  );
}
