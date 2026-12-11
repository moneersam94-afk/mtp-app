'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import type { AdminCompetitionStatus } from '@/lib/admin/competitions';
import { isReason } from '@/lib/admin/trades';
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
  const t = useTranslations('admin.competitions.actions.errors');
  if (outcome?.kind === 'error') {
    const detail = outcome.detail ?? '';
    if (detail.includes("this month's budget") || detail.includes('cannot pay these prizes')) {
      return (
        <Notice kind="error" title={t('overBudget')}>
          <bdi dir="ltr">{detail}</bdi>
        </Notice>
      );
    }
    if (detail.includes('Another competition runs')) {
      return <Notice kind="error" title={t('overlap')} />;
    }
    if (outcome.key === 'notAvailable' || outcome.key === 'conflict') {
      return <Notice kind="error" title={t(outcome.key)} />;
    }
  }
  return <OutcomeNotice outcome={outcome} />;
}

/**
 * Publishing a draft (fresh authenticator code; its prizes are reserved from the month's
 * budget), cancelling, and paying the reviewed places (fresh code).
 */
export function CompetitionActions({
  id,
  status,
  winners,
}: {
  id: number;
  status: AdminCompetitionStatus;
  /** How many places have someone to pay, for the payment button. */
  winners: number;
}) {
  const t = useTranslations('admin.competitions.actions');
  const action = useAction();
  const [code, setCode] = useState('');
  const [reason, setReason] = useState('');
  const [problems, setProblems] = useState<{ code?: boolean; reason?: boolean }>({});

  const setStatus = (name: 'publish' | 'cancel', why: string | null) =>
    action.run(
      (requestId) =>
        supabaseBrowser().rpc('admin_set_competition_status', {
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
                    supabaseBrowser().rpc('admin_pay_competition', {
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

/** Takes an entry out of the places (with a reason) or brings it back, during the review. */
export function EntryReview({ entry, excluded }: { entry: number; excluded: boolean }) {
  const t = useTranslations('admin.competitions.review');
  const action = useAction();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(false);

  const call = (exclude: boolean, why: string | null) =>
    action.run(
      (requestId) =>
        supabaseBrowser().rpc('admin_set_competition_entry', {
          p_entry: entry,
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

/** Cancels one pending competition prize: a reason and a fresh authenticator code. */
export function CancelCompetitionPrize({ id }: { id: number }) {
  const t = useTranslations('admin.competitions.review');
  const action = useAction();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [problems, setProblems] = useState<{ reason?: boolean; code?: boolean }>({});

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = { reason: !isReason(reason), code: !SIX_DIGITS.test(code) };
    setProblems(found);
    if (found.reason || found.code || !(await action.verifyCode(code))) return;
    await action.run(
      (requestId) =>
        supabaseBrowser().rpc('admin_cancel_leaderboard_prize', {
          p_prize_id: id,
          p_reason: reason,
          p_request_id: requestId,
        }),
      () => t('prizeCancelled'),
    );
  }

  if (!open) {
    return (
      <Button variant="secondary" onClick={() => setOpen(true)}>
        {t('cancelPrize')}
      </Button>
    );
  }
  return (
    <form onSubmit={submit} className="flex min-w-0 flex-col gap-3" noValidate>
      <OutcomeNotice outcome={action.outcome} />
      <ReasonField value={reason} onChange={setReason} error={Boolean(problems.reason)} />
      <AppCodeField value={code} onChange={setCode} error={Boolean(problems.code)} />
      <Button type="submit" variant="destructive" disabled={action.busy} className="self-start">
        {t('confirmCancelPrize')}
      </Button>
    </form>
  );
}
