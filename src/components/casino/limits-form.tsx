'use client';

import { Clock, Coffee, ShieldAlert } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState, type ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { CodeField } from '@/components/ui/field';
import { ConfirmDialog } from '@/components/ui/overlay';
import { formatLocalTime } from '@/components/wallet/local-time';
import { useRouter } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { endsAt } from '@/lib/casino/safety';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { casinoBase, type Space } from './space';
import { useDurationLabel } from './use-duration-label';

/** The part of get_my_casino_safety this screen reads. */
export type Limits = {
  session_minutes: number | null;
  session_pending_minutes: number | null;
  session_pending_removal: boolean;
  session_pending_at: string | null;
  reminder_minutes: number;
  reminder_default_minutes: number;
  reminder_pending_minutes: number | null;
  reminder_pending_at: string | null;
  break_periods: string[];
  exclusion_periods: string[];
};

const SESSION_MAX = 1440;

type Problem = 'limit_out_of_range' | 'period_not_offered' | 'error';

const problemOf = (hint: string | undefined): Problem =>
  hint === 'limit_out_of_range' || hint === 'period_not_offered' ? hint : 'error';

function Section({
  id,
  icon: Icon,
  title,
  children,
}: {
  id: string;
  icon: typeof Clock;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4 rounded-2xl bg-card p-4 sm:p-5">
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-gold"
        >
          <Icon className="size-5" />
        </span>
        <h2 id={id} className="text-lg font-semibold">
          {title}
        </h2>
      </div>
      {children}
    </section>
  );
}

/** One number limit: current value, an input to change it, and what is still waiting. */
function MinutesLimit({
  kind,
  max,
  current,
  removable,
  pendingMinutes,
  pendingRemoval,
  pendingAt,
}: {
  kind: 'session_minutes' | 'reminder_minutes';
  max: number;
  current: number | null;
  removable: boolean;
  pendingMinutes: number | null;
  pendingRemoval: boolean;
  pendingAt: string | null;
}) {
  const t = useTranslations('casino.safety.limits');
  const group = kind === 'session_minutes' ? 'session' : 'reminder';
  const locale = useLocale() as Locale;
  const duration = useDurationLabel();
  const router = useRouter();
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  // One request id per value asked for, so a retry of the same change is applied once.
  const attempt = useRef<{ key: string; id: string } | null>(null);

  const minutes = /^[1-9]\d{0,3}$/.test(value) ? Number(value) : null;
  const valid = minutes !== null && minutes <= max;

  async function save(next: number | null) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    setSaved(null);
    const key = String(next);
    if (attempt.current?.key !== key) attempt.current = { key, id: crypto.randomUUID() };
    const { data, error } = await supabaseBrowser().rpc('set_my_casino_limit', {
      p_kind: kind,
      // The generated type leaves out null (remove the limit); the function accepts it.
      p_minutes: next as number,
      p_request_id: attempt.current.id,
    });
    setBusy(false);
    if (error) {
      setProblem(problemOf(error.hint));
      return;
    }
    attempt.current = null;
    setValue('');
    // A change that takes effect later says when; one that applies now just says it was saved.
    const effective = typeof data === 'string' ? data : null;
    setSaved(
      effective && new Date(effective).getTime() > Date.now() + 60_000
        ? t('savedLater', { date: formatLocalTime(effective, locale) })
        : t('saved'),
    );
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      <p>
        <span className="text-muted-foreground">{t(`${group}.current`)}: </span>
        <strong data-testid={`limit-${group}`}>
          {current === null ? t('session.none') : duration.minutes(current)}
        </strong>
      </p>
      {pendingAt && (pendingMinutes !== null || pendingRemoval) && (
        <Notice
          title={
            pendingRemoval
              ? t('session.pendingRemoval', { date: formatLocalTime(pendingAt, locale) })
              : t(`${group}.pendingTo`, {
                  minutes: duration.minutes(pendingMinutes ?? 0),
                  date: formatLocalTime(pendingAt, locale),
                })
          }
        />
      )}
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid) void save(minutes);
        }}
      >
        <CodeField
          label={t(`${group}.minutes`)}
          hint={t(`${group}.hint`, { max })}
          inputMode="numeric"
          value={value}
          onChange={(event) => setValue(event.target.value.trim())}
          {...(value !== '' && !valid && { error: t('errors.limit_out_of_range') })}
        />
        {problem && <Notice kind="error" title={t(`errors.${problem}`)} />}
        {saved && <Notice title={saved} />}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" busy={busy} aria-disabled={busy || !valid || undefined}>
            {t(`${group}.save`)}
          </Button>
          {removable && current !== null && (
            <Button variant="secondary" busy={busy} onClick={() => void save(null)}>
              {t('session.remove')}
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}

/** One button per period the owner offers; each asks for a confirmation that says it is final. */
function BlockButtons({
  kind,
  periods,
  space,
}: {
  kind: 'break' | 'exclusion';
  periods: string[];
  space: Space;
}) {
  const t = useTranslations('casino.safety.limits');
  const locale = useLocale() as Locale;
  const duration = useDurationLabel();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const attempt = useRef<{ key: string; id: string } | null>(null);

  async function start(period: string) {
    setBusy(true);
    setProblem(null);
    if (attempt.current?.key !== period) attempt.current = { key: period, id: crypto.randomUUID() };
    const { error } = await supabaseBrowser().rpc('start_my_casino_block', {
      p_kind: kind,
      p_period: period,
      p_request_id: attempt.current.id,
    });
    setBusy(false);
    if (error) {
      setProblem(problemOf(error.hint));
      return;
    }
    attempt.current = null;
    // The casino page now shows the closed card.
    router.push(casinoBase(space));
  }

  return (
    <div className="flex flex-col gap-3">
      {problem && <Notice kind="error" title={t(`errors.${problem}`)} />}
      <div className="flex flex-wrap gap-2">
        {periods.map((period) => {
          const permanent = period === 'permanent';
          const end = permanent ? null : endsAt(new Date(), period);
          const label = duration.iso(period);
          return (
            <ConfirmDialog
              key={period}
              trigger={
                <Button
                  variant="secondary"
                  busy={busy}
                  data-testid={`${kind}-${period}`}
                  className="min-h-12"
                >
                  {permanent ? t('exclusion.permanentButton') : label}
                </Button>
              }
              title={t(`${kind}.confirmTitle`, { period: label })}
              text={
                permanent || !end
                  ? t('exclusion.confirmPermanent')
                  : t(`${kind}.confirmText`, { date: formatLocalTime(end.toISOString(), locale) })
              }
              cancelLabel={t('cancel')}
              confirmLabel={t(`${kind}.confirm`)}
              destructive={kind === 'exclusion'}
              onConfirm={() => void start(period)}
            />
          );
        })}
      </div>
    </div>
  );
}

/** The person's own limits, breaks and self-exclusion (docs/rules/casino.md §6). */
export function LimitsForm({
  limits,
  raiseWait,
  space = 'demo',
}: {
  limits: Limits;
  raiseWait: string;
  space?: Space;
}) {
  const t = useTranslations('casino.safety.limits');
  const duration = useDurationLabel();

  return (
    <>
      <p className="text-muted-foreground">{t('intro', { wait: duration.iso(raiseWait) })}</p>
      <Section id="limit-session-title" icon={Clock} title={t('session.title')}>
        <MinutesLimit
          kind="session_minutes"
          max={SESSION_MAX}
          current={limits.session_minutes}
          removable
          pendingMinutes={limits.session_pending_minutes}
          pendingRemoval={limits.session_pending_removal}
          pendingAt={limits.session_pending_at}
        />
      </Section>
      <Section id="limit-reminder-title" icon={Clock} title={t('reminder.title')}>
        <p className="text-muted-foreground">
          {t('reminder.text', { default: duration.minutes(limits.reminder_default_minutes) })}
        </p>
        <MinutesLimit
          kind="reminder_minutes"
          max={limits.reminder_default_minutes}
          current={limits.reminder_minutes}
          removable={false}
          pendingMinutes={limits.reminder_pending_minutes}
          pendingRemoval={false}
          pendingAt={limits.reminder_pending_at}
        />
      </Section>
      <Section id="limit-break-title" icon={Coffee} title={t('break.title')}>
        <p className="text-muted-foreground">{t('break.text')}</p>
        <BlockButtons kind="break" periods={limits.break_periods} space={space} />
      </Section>
      <Section id="limit-exclusion-title" icon={ShieldAlert} title={t('exclusion.title')}>
        <p className="text-muted-foreground">{t('exclusion.text')}</p>
        <Notice kind="error" title={t('exclusion.warning')} />
        <BlockButtons kind="exclusion" periods={limits.exclusion_periods} space={space} />
      </Section>
    </>
  );
}
