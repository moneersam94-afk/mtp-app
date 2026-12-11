'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { TextField } from '@/components/ui/field';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { AppCodeField, OutcomeNotice, SIX_DIGITS, useAction } from './trade-actions';

// A number of USDT, zero allowed (it stops new prizes), six decimals at most.
const BUDGET = /^(0|[1-9][0-9]{0,13})(\.[0-9]{1,6})?$/;

/** The monthly marketing budget: one number and a fresh authenticator code. */
export function MarketingBudgetForm({ current }: { current: string | null }) {
  const t = useTranslations('admin.challenges.budget');
  const action = useAction();
  const [amount, setAmount] = useState(current ?? '');
  const [code, setCode] = useState('');
  const [problems, setProblems] = useState<{ amount?: boolean; code?: boolean }>({});

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = { amount: !BUDGET.test(amount.trim()), code: !SIX_DIGITS.test(code) };
    setProblems(found);
    if (found.amount || found.code || !(await action.verifyCode(code))) return;
    await action.run(
      (requestId) =>
        supabaseBrowser().rpc('admin_set_marketing_budget', {
          p_amount: amount.trim(),
          p_request_id: requestId,
        }),
      () => t('saved'),
    );
    setCode('');
  }

  const belowCommitted =
    action.outcome?.kind === 'error' &&
    action.outcome.key === 'invalid' &&
    action.outcome.detail?.includes('already spent or reserved');

  return (
    <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
      {belowCommitted ? (
        <Notice kind="error" title={t('belowCommitted')} />
      ) : (
        <OutcomeNotice outcome={action.outcome} />
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label={t('field')}
          hint={t('fieldHint')}
          inputMode="decimal"
          dir="ltr"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          {...(problems.amount && { error: t('fieldError') })}
        />
        <AppCodeField value={code} onChange={setCode} error={Boolean(problems.code)} />
      </div>
      <Button type="submit" disabled={action.busy} className="self-start">
        {t('save')}
      </Button>
    </form>
  );
}
