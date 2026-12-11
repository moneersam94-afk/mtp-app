'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { TextField } from '@/components/ui/field';
import type { BoardSettings, BoardSettingVersions } from '@/lib/admin/boards';
import { isReason } from '@/lib/admin/trades';
import type { BoardSettingKey, BoardStatus } from '@/lib/boards';
import { supabaseBrowser } from '@/lib/supabase/browser';

import {
  AppCodeField,
  OutcomeNotice,
  ReasonField,
  SIX_DIGITS,
  Section,
  useAction,
  type Outcome,
} from './trade-actions';

/** A refusal this screen explains in its own words; anything else uses the shared wording. */
function ActionNotice({ outcome }: { outcome: Outcome | null }) {
  const t = useTranslations('admin.boards.actions.errors');
  if (outcome?.kind === 'error') {
    const detail = outcome.detail ?? '';
    if (detail.includes("this month's budget") || detail.includes('cannot pay these prizes')) {
      return (
        <Notice kind="error" title={t('overBudget')}>
          <bdi dir="ltr">{detail}</bdi>
        </Notice>
      );
    }
    if (outcome.key === 'notAvailable' || outcome.key === 'conflict') {
      return <Notice kind="error" title={t(outcome.key)} />;
    }
  }
  return <OutcomeNotice outcome={outcome} />;
}

/**
 * Publishing a draft (fresh authenticator code; its prizes are reserved from the month's
 * marketing budget), cancelling, and paying the reviewed places (fresh code).
 */
export function BoardActions({
  id,
  status,
  winners,
}: {
  id: number;
  status: BoardStatus;
  /** How many places have someone to pay, for the payment button. */
  winners: number;
}) {
  const t = useTranslations('admin.boards.actions');
  const action = useAction();
  const [code, setCode] = useState('');
  const [reason, setReason] = useState('');
  const [problems, setProblems] = useState<{ code?: boolean; reason?: boolean }>({});

  const setStatus = (name: 'publish' | 'cancel', why: string | null) =>
    action.run(
      (requestId) =>
        supabaseBrowser().rpc('admin_set_monthly_board_status', {
          p_id: id,
          p_action: name,
          p_reason: why as string,
          p_request_id: requestId,
        }),
      () => t(`done.${name}`),
    );

  async function withCode(event: FormEvent, then: () => Promise<boolean>) {
    event.preventDefault();
    const wrong = !SIX_DIGITS.test(code);
    setProblems({ code: wrong });
    if (wrong || !(await action.verifyCode(code))) return;
    if (await then()) setCode('');
  }

  async function cancel(event: FormEvent) {
    event.preventDefault();
    const needsReason = status !== 'draft';
    const wrong = needsReason && !isReason(reason);
    setProblems({ reason: wrong });
    if (wrong) return;
    await setStatus('cancel', needsReason ? reason : null);
  }

  if (status === 'cancelled' || status === 'paid') return null;

  return (
    <div className="flex flex-col gap-4">
      <ActionNotice outcome={action.outcome} />
      {status === 'draft' && (
        <Section id="publish-title" title={t('publishTitle')} hint={t('publishHint')}>
          <form
            onSubmit={(event) => withCode(event, () => setStatus('publish', null))}
            className="flex flex-col gap-3"
            noValidate
          >
            <AppCodeField value={code} onChange={setCode} error={Boolean(problems.code)} />
            <Button type="submit" disabled={action.busy} className="self-start">
              {t('publish')}
            </Button>
          </form>
        </Section>
      )}
      {status === 'ended' && (
        <Section id="pay-title" title={t('payTitle')} hint={t('payHint')}>
          <form
            onSubmit={(event) =>
              withCode(event, () =>
                action.run(
                  (requestId) =>
                    supabaseBrowser().rpc('admin_pay_monthly_board', {
                      p_id: id,
                      p_request_id: requestId,
                    }),
                  () => t('done.pay'),
                ),
              )
            }
            className="flex flex-col gap-3"
            noValidate
          >
            <AppCodeField value={code} onChange={setCode} error={Boolean(problems.code)} />
            <Button type="submit" disabled={action.busy} className="self-start">
              {t('pay', { count: winners })}
            </Button>
          </form>
        </Section>
      )}
      {(status === 'draft' || status === 'published') && (
        <Section
          id="cancel-title"
          title={t('cancelTitle')}
          hint={status === 'draft' ? t('discardHint') : t('cancelHint')}
        >
          <form onSubmit={cancel} className="flex flex-col gap-3" noValidate>
            {status !== 'draft' && (
              <ReasonField value={reason} onChange={setReason} error={Boolean(problems.reason)} />
            )}
            <Button
              type="submit"
              variant="destructive"
              disabled={action.busy}
              className="self-start"
            >
              {status === 'draft' ? t('discard') : t('cancel')}
            </Button>
          </form>
        </Section>
      )}
    </div>
  );
}

/** Takes a person out of the places (with a reason) or brings them back, during the review. */
export function BoardEntryReview({
  board,
  user,
  excluded,
}: {
  board: number;
  user: string;
  excluded: boolean;
}) {
  const t = useTranslations('admin.boards.review');
  const action = useAction();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(false);

  const call = (exclude: boolean, why: string | null) =>
    action.run(
      (requestId) =>
        supabaseBrowser().rpc('admin_set_monthly_board_entry', {
          p_id: board,
          p_user: user,
          p_excluded: exclude,
          p_reason: why as string,
          p_request_id: requestId,
        }),
      () => (exclude ? t('excluded') : t('included')),
    );

  async function exclude(event: FormEvent) {
    event.preventDefault();
    const wrong = !isReason(reason);
    setProblem(wrong);
    if (wrong) return;
    if (await call(true, reason)) setOpen(false);
  }

  if (excluded) {
    return (
      <div className="flex flex-col items-start gap-2">
        <OutcomeNotice outcome={action.outcome} />
        <Button variant="secondary" disabled={action.busy} onClick={() => call(false, null)}>
          {t('include')}
        </Button>
      </div>
    );
  }
  if (!open) {
    return (
      <Button variant="secondary" onClick={() => setOpen(true)}>
        {t('exclude')}
      </Button>
    );
  }
  return (
    <form onSubmit={exclude} className="flex min-w-0 flex-col gap-3" noValidate>
      <OutcomeNotice outcome={action.outcome} />
      <ReasonField value={reason} onChange={setReason} error={problem} />
      <Button type="submit" variant="destructive" disabled={action.busy} className="self-start">
        {t('confirmExclude')}
      </Button>
    </form>
  );
}

const fields: { key: BoardSettingKey; label: 'referralMin' | 'academyMin' }[] = [
  { key: 'boards.referral_min', label: 'referralMin' },
  { key: 'boards.academy_min', label: 'academyMin' },
];
const COUNT = /^[1-9][0-9]{0,3}$/;

/**
 * The least number each board needs before someone takes a place: 1 to 10,000. A board
 * stays closed until its number is set. A change needs a reason and a fresh code.
 */
export function BoardSettingsForm({
  current,
  versions,
}: {
  current: BoardSettings;
  versions: BoardSettingVersions;
}) {
  const t = useTranslations('admin.boards.settings');
  const action = useAction();
  const initial = Object.fromEntries(fields.map(({ key }) => [key, current[key] ?? ''])) as Record<
    BoardSettingKey,
    string
  >;
  const [values, setValues] = useState(initial);
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [problems, setProblems] = useState<
    Partial<Record<BoardSettingKey | 'reason' | 'code', boolean>>
  >({});
  const changed = fields.filter(({ key }) => values[key].trim() !== initial[key]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (changed.length === 0) {
      action.setOutcome({ kind: 'done', text: t('nothing') });
      return;
    }
    const found: typeof problems = { reason: !isReason(reason), code: !SIX_DIGITS.test(code) };
    for (const { key } of changed) {
      found[key] = !COUNT.test(values[key].trim()) || Number(values[key]) > 10000;
    }
    setProblems(found);
    if (Object.values(found).some(Boolean) || !(await action.verifyCode(code))) return;
    const ok = await action.run(
      (requestId) =>
        supabaseBrowser().rpc('set_settings', {
          p_changes: changed.map(({ key }) => ({
            key,
            value: values[key].trim(),
            // The version this change replaces; null for a value set for the first time.
            expected_version: versions[key],
          })),
          p_reason: reason.trim(),
          p_request_id: requestId,
        }),
      () => t('saved'),
    );
    setCode('');
    if (ok) setReason('');
  }

  return (
    <form className="flex flex-col gap-4" noValidate onSubmit={submit}>
      <OutcomeNotice outcome={action.outcome} />
      <div className="grid gap-4 sm:grid-cols-2">
        {fields.map(({ key, label }) => (
          <TextField
            key={key}
            label={t(label)}
            hint={t(`${label}Hint`)}
            inputMode="numeric"
            dir="ltr"
            autoComplete="off"
            placeholder={current[key] === null ? t('notSet') : undefined}
            value={values[key]}
            onChange={(event) => setValues({ ...values, [key]: event.target.value })}
            {...(problems[key] && { error: t('invalid') })}
          />
        ))}
      </div>
      <ReasonField value={reason} onChange={setReason} error={Boolean(problems.reason)} />
      <AppCodeField value={code} onChange={setCode} error={Boolean(problems.code)} />
      <div>
        <Button type="submit" busy={action.busy}>
          {t('save')}
        </Button>
      </div>
    </form>
  );
}
