'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { isReason } from '@/lib/admin/trades';
import type { ChallengeStatus } from '@/lib/challenges';
import { supabaseBrowser } from '@/lib/supabase/browser';

import {
  AppCodeField,
  OutcomeNotice,
  ReasonField,
  SIX_DIGITS,
  Section,
  useAction,
} from './trade-actions';

/** Publishing (fresh authenticator code), pausing, resuming and cancelling a challenge. */
export function ChallengeActions({ id, status }: { id: number; status: ChallengeStatus }) {
  const t = useTranslations('admin.challenges.actions');
  const action = useAction();
  const [code, setCode] = useState('');
  const [reason, setReason] = useState('');
  const [problems, setProblems] = useState<{ code?: boolean; reason?: boolean }>({});

  const call = (name: 'publish' | 'pause' | 'resume' | 'cancel', why: string | null) =>
    action.run(
      (requestId) =>
        supabaseBrowser().rpc('admin_set_challenge_status', {
          p_id: id,
          p_action: name,
          p_reason: why as string,
          p_request_id: requestId,
        }),
      () => t(`done.${name}`),
    );

  async function publish(event: FormEvent) {
    event.preventDefault();
    const wrong = !SIX_DIGITS.test(code);
    setProblems({ code: wrong });
    if (wrong || !(await action.verifyCode(code))) return;
    await call('publish', null);
    setCode('');
  }

  async function cancel(event: FormEvent) {
    event.preventDefault();
    const needsReason = status !== 'draft';
    const wrong = needsReason && !isReason(reason);
    setProblems({ reason: wrong });
    if (wrong) return;
    await call('cancel', needsReason ? reason : null);
  }

  if (status === 'cancelled') return null;

  return (
    <div className="flex flex-col gap-4">
      {action.outcome?.kind === 'error' &&
      action.outcome.key === 'invalid' &&
      action.outcome.detail?.includes("this month's budget") ? (
        // Publishing or resuming reserves what the challenge may pay.
        <Notice kind="error" title={t('errors.overBudget')}>
          <bdi dir="ltr">{action.outcome.detail}</bdi>
        </Notice>
      ) : action.outcome?.kind === 'error' &&
        (action.outcome.key === 'notAvailable' || action.outcome.key === 'conflict') ? (
        // The trade wording does not fit here: say what stops a challenge.
        <Notice kind="error" title={t(`errors.${action.outcome.key}`)} />
      ) : (
        <OutcomeNotice outcome={action.outcome} />
      )}
      {status === 'draft' && (
        <Section id="publish-title" title={t('publishTitle')} hint={t('publishHint')}>
          <form onSubmit={publish} className="flex flex-col gap-3" noValidate>
            <AppCodeField value={code} onChange={setCode} error={Boolean(problems.code)} />
            <Button type="submit" disabled={action.busy} className="self-start">
              {t('publish')}
            </Button>
          </form>
        </Section>
      )}
      {(status === 'published' || status === 'paused') && (
        <Section id="pause-title" title={t('pauseTitle')} hint={t('pauseHint')}>
          <Button
            variant="secondary"
            disabled={action.busy}
            className="self-start"
            onClick={() => call(status === 'published' ? 'pause' : 'resume', null)}
          >
            {status === 'published' ? t('pause') : t('resume')}
          </Button>
        </Section>
      )}
      <Section
        id="cancel-title"
        title={t('cancelTitle')}
        hint={status === 'draft' ? t('discardHint') : t('cancelHint')}
      >
        <form onSubmit={cancel} className="flex flex-col gap-3" noValidate>
          {status !== 'draft' && (
            <ReasonField value={reason} onChange={setReason} error={Boolean(problems.reason)} />
          )}
          <Button type="submit" variant="destructive" disabled={action.busy} className="self-start">
            {status === 'draft' ? t('discard') : t('cancel')}
          </Button>
        </form>
      </Section>
    </div>
  );
}
