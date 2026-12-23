'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { SelectField, TextField } from '@/components/ui/field';
import { LEVELS, RANKS } from '@/lib/admin/level-settings';
import { isReason, localInputToIso } from '@/lib/admin/trades';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { LevelOutcome } from './level-settings-form';
import { AppCodeField, ReasonField, SIX_DIGITS, useAction } from './trade-actions';

/** The reason and fresh code every action here needs: both checked before anything is sent. */
function useReasonAndCode(action: ReturnType<typeof useAction>) {
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [bad, setBad] = useState({ reason: false, code: false });

  return {
    reason: reason.trim(),
    /** True when both are fine and the code is fresh. */
    async check() {
      const found = { reason: !isReason(reason), code: !SIX_DIGITS.test(code) };
      setBad(found);
      return !found.reason && !found.code && (await action.verifyCode(code));
    },
    afterRun(ok: boolean) {
      setCode('');
      if (ok) setReason('');
    },
    fields: (
      <>
        <ReasonField value={reason} onChange={setReason} error={bad.reason} />
        <AppCodeField value={code} onChange={setCode} error={bad.code} />
      </>
    ),
  };
}

/** A joining reward waiting for a decision: release it (only from review) or reverse it. */
export function RewardActions({ id, status }: { id: number; status: string }) {
  const t = useTranslations('admin.levels.rewards');
  const action = useAction();
  const guard = useReasonAndCode(action);

  async function decide(release: boolean) {
    if (!(await guard.check())) return;
    const ok = await action.run(
      (requestId) =>
        supabaseBrowser().rpc('review_joining_reward', {
          p_id: id,
          p_release: release,
          p_reason: guard.reason,
          p_request_id: requestId,
        }),
      () => t(release ? 'released' : 'reversed'),
    );
    guard.afterRun(ok);
  }

  return (
    <form
      className="flex flex-col gap-3"
      noValidate
      onSubmit={(event) => event.preventDefault()}
      data-testid="reward-actions"
      data-id={id}
    >
      <LevelOutcome outcome={action.outcome} />
      {guard.fields}
      <div className="flex flex-wrap gap-3">
        {status === 'review' && (
          <Button type="button" busy={action.busy} onClick={() => decide(true)}>
            {t('release')}
          </Button>
        )}
        <Button type="button" variant="secondary" busy={action.busy} onClick={() => decide(false)}>
          {t('reverse')}
        </Button>
      </div>
    </form>
  );
}

/** Pins a subscriber's level or rank, optionally until a date, or lifts the pin. */
export function PinForm({
  userId,
  kind,
  pinned,
}: {
  userId: string;
  kind: 'level' | 'rank';
  pinned: string | null;
}) {
  const t = useTranslations('admin.levels');
  const action = useAction();
  const guard = useReasonAndCode(action);
  const names = kind === 'level' ? LEVELS : RANKS;
  const [choice, setChoice] = useState<string>(names[0]);
  const [until, setUntil] = useState('');
  const [untilBad, setUntilBad] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const end = pinned ? null : localInputToIso(until);
    const badEnd = !pinned && Boolean(until) && (!end || new Date(end).getTime() <= Date.now());
    setUntilBad(badEnd);
    if (badEnd || !(await guard.check())) return;
    // No name lifts the pin, no end keeps it until lifted; the generated types list values only.
    const level = (pinned ? null : choice) as unknown as string;
    const ok = await action.run(
      (requestId) =>
        kind === 'level'
          ? supabaseBrowser().rpc('set_user_level_pin', {
              p_user: userId,
              p_level: level,
              p_until: end as unknown as string,
              p_reason: guard.reason,
              p_request_id: requestId,
            })
          : supabaseBrowser().rpc('set_user_rank_pin', {
              p_user: userId,
              p_rank: level,
              p_until: end as unknown as string,
              p_reason: guard.reason,
              p_request_id: requestId,
            }),
      () => t(pinned ? 'pin.lifted' : 'pin.pinned'),
    );
    guard.afterRun(ok);
    if (ok) setUntil('');
  }

  return (
    <form
      className="flex flex-col gap-3"
      noValidate
      onSubmit={submit}
      data-testid={`${kind}-pin-form`}
    >
      <LevelOutcome outcome={action.outcome} />
      {!pinned && (
        <>
          <SelectField
            label={t(`pin.${kind}`)}
            value={choice}
            onChange={(event) => setChoice(event.target.value)}
          >
            {names.map((name) => (
              <option key={name} value={name}>
                {(t as unknown as (key: string) => string)(`${kind}Names.${name}`)}
              </option>
            ))}
          </SelectField>
          <TextField
            type="datetime-local"
            label={t('pin.until')}
            hint={t('pin.untilHint')}
            value={until}
            onChange={(event) => setUntil(event.target.value)}
            {...(untilBad && { error: t('invalid') })}
          />
        </>
      )}
      {guard.fields}
      <div>
        <Button type="submit" variant={pinned ? 'secondary' : 'primary'} busy={action.busy}>
          {pinned ? t('pin.lift') : t('pin.set')}
        </Button>
      </div>
    </form>
  );
}

/** Stops or resumes the referral shares a subscriber earns. */
export function RewardsSuspendForm({ userId, suspended }: { userId: string; suspended: boolean }) {
  const t = useTranslations('admin.levels.suspend');
  const action = useAction();
  const guard = useReasonAndCode(action);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!(await guard.check())) return;
    const ok = await action.run(
      (requestId) =>
        supabaseBrowser().rpc('set_referral_rewards_suspended', {
          p_user: userId,
          p_suspend: !suspended,
          p_reason: guard.reason,
          p_request_id: requestId,
        }),
      () => t(suspended ? 'resumed' : 'suspended'),
    );
    guard.afterRun(ok);
  }

  return (
    <form
      className="flex flex-col gap-3"
      noValidate
      onSubmit={submit}
      data-testid="suspend-rewards-form"
    >
      <LevelOutcome outcome={action.outcome} />
      {guard.fields}
      <div>
        <Button type="submit" variant={suspended ? 'primary' : 'secondary'} busy={action.busy}>
          {suspended ? t('resume') : t('suspend')}
        </Button>
      </div>
    </form>
  );
}

/** Takes back every fee share one upline referrer got from this subscriber; shows the total. */
export function TakeBackSharesForm({ referee, referrer }: { referee: string; referrer: string }) {
  const t = useTranslations('admin.levels.shares');
  const action = useAction();
  const guard = useReasonAndCode(action);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!(await guard.check())) return;
    let total = '';
    const ok = await action.run(
      async (requestId) => {
        const result = await supabaseBrowser().rpc('reverse_referral_shares', {
          p_referrer: referrer,
          p_referee: referee,
          p_reason: guard.reason,
          p_request_id: requestId,
        });
        total = String(result.data ?? '');
        return result;
      },
      () => t('done', { total }),
    );
    guard.afterRun(ok);
  }

  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={submit} data-testid="take-back-form">
      <LevelOutcome outcome={action.outcome} />
      {guard.fields}
      <div>
        <Button type="submit" variant="secondary" busy={action.busy}>
          {t('takeBack')}
        </Button>
      </div>
    </form>
  );
}
