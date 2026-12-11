import {
  ArrowRight,
  CircleCheck,
  Flame,
  Gift,
  Medal,
  Rocket,
  Star,
  Target,
  Trophy,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import { Amount } from '@/components/ui/amount';
import { Tag } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import {
  isDemoTemplate,
  localized,
  percentTemplates,
  templatePlace,
  type ChallengePrizeView,
  type ChallengeView,
} from '@/lib/challenges';
import { parseUsdt } from '@/lib/money';
import { cn } from '@/lib/utils';

import { TimeUntil } from './time-until';

const icons: Record<string, LucideIcon> = {
  trophy: Trophy,
  star: Star,
  target: Target,
  rocket: Rocket,
  flame: Flame,
  gift: Gift,
  medal: Medal,
  zap: Zap,
};

/**
 * One challenge: the prize, the time left and each task with its progress and a way to it.
 * In the admin's preview (state "preview") the links are shown but nothing is counted.
 */
export async function ChallengeCard({
  locale,
  challenge,
  prize,
  demoHold = null,
}: {
  locale: Locale;
  challenge: ChallengeView;
  /** The caller's prize in this challenge, when they won one. */
  prize?: ChallengePrizeView | undefined;
  /** Minutes a demo position must stay open to count (get_demo_challenge_rules). */
  demoHold?: number | null;
}) {
  const t = await getTranslations({ locale, namespace: 'challenges' });
  const money = await getTranslations({ locale, namespace: 'money' });
  const { title, description } = localized(locale, challenge);
  const Icon = icons[challenge.icon] ?? Trophy;
  const done = challenge.tasks.every((task) => task.progress >= task.target);
  const running = challenge.state === 'active' || challenge.state === 'preview';
  // The countdown runs in the browser: it gets only its own texts.
  const countdown = { challenges: { left: (await getMessages({ locale })).challenges.left } };
  const titleId = `challenge-${challenge.id}`;
  const hasDemo = challenge.tasks.some((task) => isDemoTemplate(task.template));

  return (
    <article
      aria-labelledby={titleId}
      data-testid="challenge-card"
      className="flex flex-col gap-4 rounded-2xl bg-card p-5"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className={cn(
            'inline-flex size-12 shrink-0 items-center justify-center rounded-2xl',
            challenge.state === 'ended' ? 'bg-muted text-muted-foreground' : 'bg-gold/15 text-gold',
          )}
        >
          <Icon className="size-6" />
        </span>
        <div className="flex min-w-0 grow flex-col gap-1">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <h3 id={titleId} className="min-w-0 text-lg font-semibold wrap-anywhere">
              {title}
            </h3>
            {challenge.state !== 'active' && <Tag>{t(`states.${challenge.state}`)}</Tag>}
          </div>
          <p className="flex flex-wrap items-baseline gap-x-1.5 text-sm">
            <span className="text-muted-foreground">{t('prize')}</span>
            <Amount
              value={parseUsdt(challenge.reward)}
              precision="short"
              className="font-semibold text-gold"
            />
            <span className="text-muted-foreground">{money('unit')}</span>
          </p>
        </div>
      </div>

      {description && <p className="wrap-anywhere text-muted-foreground">{description}</p>}

      <p className="text-sm text-muted-foreground">
        {running ? (
          <>
            {t('endsIn')}{' '}
            <NextIntlClientProvider messages={countdown}>
              <TimeUntil target={challenge.ends_at} />
            </NextIntlClientProvider>
          </>
        ) : challenge.state === 'upcoming' ? (
          <>
            {t('startsIn')}{' '}
            <NextIntlClientProvider messages={countdown}>
              <TimeUntil target={challenge.starts_at} />
            </NextIntlClientProvider>
          </>
        ) : challenge.state === 'paused' ? (
          t('pausedNote')
        ) : (
          <>
            {t('endedAt')} <LocalTime iso={challenge.ends_at} locale={locale} />
          </>
        )}
      </p>

      <ol className="flex flex-col divide-y divide-border rounded-xl bg-muted/50 px-4">
        {challenge.tasks.map((task) => {
          const complete = task.progress >= task.target;
          const label = t(`tasks.${task.template}`, { target: task.target });
          const demo = isDemoTemplate(task.template);
          // A return target is a whole percent: "1% / 5%".
          const unit = percentTemplates.includes(task.template) ? '%' : '';
          return (
            <li key={task.template} className="flex flex-col gap-2 py-3">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="flex min-w-0 items-center gap-2 font-semibold">
                  {complete && (
                    <CircleCheck aria-hidden="true" className="size-5 shrink-0 text-profit" />
                  )}
                  <span className="wrap-anywhere">{label}</span>
                  {demo && <Tag>{t('demoTag')}</Tag>}
                </span>
                <bdi dir="ltr" className="text-sm text-muted-foreground tabular-nums">
                  {`${Math.min(task.progress, task.target)}${unit} / ${task.target}${unit}`}
                </bdi>
              </div>
              <progress
                aria-label={label}
                value={Math.min(task.progress, task.target)}
                max={task.target}
                className="h-2 w-full appearance-none overflow-hidden rounded-full bg-muted [&::-moz-progress-bar]:bg-gold [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-gold"
              >
                {`${task.progress} / ${task.target}`}
              </progress>
              {running && !complete && (
                <Link
                  // Each template's place is one of the app's screens.
                  href={templatePlace[task.template] as '/account/team'}
                  className="inline-flex min-h-touch items-center gap-1.5 self-start rounded-full px-1 text-sm font-semibold text-primary hover:underline"
                >
                  {t('go')}
                  <ArrowRight aria-hidden="true" className="size-4 shrink-0 rtl:-scale-x-100" />
                </Link>
              )}
            </li>
          );
        })}
      </ol>
      {hasDemo && demoHold !== null && (
        <p className="text-sm text-muted-foreground" data-testid="demo-rule">
          {t('demoRule', { minutes: demoHold })}
        </p>
      )}

      {prize ? (
        <div
          data-testid="challenge-prize"
          className={cn(
            'flex flex-col gap-1 rounded-xl p-4',
            prize.status === 'cancelled' ? 'bg-muted' : 'bg-gold/15',
          )}
        >
          <p className="flex flex-wrap items-baseline gap-x-1.5 font-semibold">
            {prize.status === 'cancelled' ? (
              t('prizeState.cancelled')
            ) : prize.status === 'pending' ? (
              <>
                {t('prizeState.pending')}
                <Amount value={parseUsdt(prize.amount)} precision="short" className="text-gold" />
                {money('unit')}
              </>
            ) : (
              <>
                <CircleCheck
                  aria-hidden="true"
                  className="size-5 shrink-0 self-center text-profit"
                />
                {t('prizeState.won')}
                <Amount value={parseUsdt(prize.amount)} precision="short" className="text-gold" />
                {money('unit')}
              </>
            )}
          </p>
          {prize.status === 'pending' && prize.expires_at && (
            <>
              <p className="text-sm text-muted-foreground">
                {t('prizeState.pendingHint')} <LocalTime iso={prize.expires_at} locale={locale} />
              </p>
              <Link
                href="/account/settings/identity"
                className="inline-flex min-h-touch items-center gap-1.5 self-start rounded-full px-1 text-sm font-semibold text-primary hover:underline"
              >
                {t('prizeState.verify')}
                <ArrowRight aria-hidden="true" className="size-4 shrink-0 rtl:-scale-x-100" />
              </Link>
            </>
          )}
        </div>
      ) : (
        done &&
        challenge.state !== 'preview' && (
          <p className="flex items-center gap-2 font-semibold text-profit">
            <CircleCheck aria-hidden="true" className="size-5 shrink-0" />
            {challenge.state === 'active' ? t('allDoneSoon') : t('allDone')}
          </p>
        )
      )}
    </article>
  );
}
