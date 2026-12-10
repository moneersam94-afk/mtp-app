'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { isReason } from '@/lib/admin/trades';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { AppCodeField, OutcomeNotice, ReasonField, SIX_DIGITS, useAction } from './trade-actions';

/** Cancels one pending prize: a reason and a fresh authenticator code. */
export function CancelPrize({ id }: { id: number }) {
  const t = useTranslations('admin.challenges.prizes');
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
        supabaseBrowser().rpc('admin_cancel_challenge_prize', {
          p_prize_id: id,
          p_reason: reason,
          p_request_id: requestId,
        }),
      () => t('cancelled'),
    );
  }

  if (!open) {
    return (
      <Button variant="secondary" onClick={() => setOpen(true)}>
        {t('cancel')}
      </Button>
    );
  }
  return (
    <form onSubmit={submit} className="flex min-w-0 flex-col gap-3" noValidate>
      <OutcomeNotice outcome={action.outcome} />
      <ReasonField value={reason} onChange={setReason} error={Boolean(problems.reason)} />
      <AppCodeField value={code} onChange={setCode} error={Boolean(problems.code)} />
      <Button type="submit" variant="destructive" disabled={action.busy} className="self-start">
        {t('confirmCancel')}
      </Button>
    </form>
  );
}
