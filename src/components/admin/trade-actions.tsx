'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent, type ReactNode } from 'react';

import { verifyAppCode } from '@/components/auth/verify-app-code';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { CodeField, TextField } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import type { AdminTrade } from '@/lib/admin/load';
import { adminErrorKey, isPositiveDecimal, isReason, type AdminErrorKey } from '@/lib/admin/trades';
import { supabaseBrowser } from '@/lib/supabase/browser';

export type Outcome =
  | { kind: 'done'; text: string }
  | { kind: 'error'; key: AdminErrorKey | 'wrongAppCode' | 'tooMany'; detail?: string };

export const SIX_DIGITS = /^[0-9]{6}$/;

type CallError = { code?: string; message?: string; hint?: string } | null;

/** One action: its own request id, its own answer. A new id after each success. */
export function useAction() {
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const router = useRouter();

  async function run(
    call: (requestId: string) => PromiseLike<{ error: CallError }>,
    /** Read after the call, so it can say what the call returned. */
    done: () => string,
  ) {
    setBusy(true);
    setOutcome(null);
    const { error } = await call(requestId);
    setBusy(false);
    if (error) {
      setOutcome({
        kind: 'error',
        key: adminErrorKey(error),
        ...(error.message && { detail: error.message }),
      });
      return false;
    }
    setOutcome({ kind: 'done', text: done() });
    setRequestId(crypto.randomUUID());
    router.refresh();
    return true;
  }

  /** Checks a fresh authenticator code first: the database refuses these actions without one. */
  async function verifyCode(code: string): Promise<boolean> {
    setBusy(true);
    const verified = await verifyAppCode(supabaseBrowser(), code);
    setBusy(false);
    if (verified === 'ok') return true;
    setOutcome({ kind: 'error', key: verified === 'too-many' ? 'tooMany' : 'wrongAppCode' });
    return false;
  }

  return { busy, setBusy, outcome, setOutcome, run, verifyCode, requestId };
}

export function Section({
  id,
  title,
  hint,
  children,
}: {
  id: string;
  title: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3 rounded-xl bg-card p-4">
      <h3 id={id} className="font-semibold">
        {title}
      </h3>
      <p className="text-muted-foreground">{hint}</p>
      {children}
    </section>
  );
}

export function OutcomeNotice({ outcome }: { outcome: Outcome | null }) {
  const t = useTranslations('admin');
  if (!outcome) return null;
  if (outcome.kind === 'done') return <Notice title={outcome.text} />;
  return (
    <Notice kind="error" title={t(`errors.${outcome.key}`)}>
      {(outcome.key === 'invalid' || outcome.key === 'generic') && outcome.detail && (
        <bdi dir="ltr">{outcome.detail}</bdi>
      )}
    </Notice>
  );
}

export function ReasonField({
  value,
  onChange,
  error,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  error: boolean;
  label?: string;
}) {
  const t = useTranslations('admin');
  return (
    <TextField
      label={label ?? t('trades.reason')}
      hint={t('trades.reasonHint')}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      {...(error && { error: t('errors.reason') })}
    />
  );
}

/** The six digits from the authenticator app, for the actions that need a fresh code. */
export function AppCodeField({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  error: boolean;
}) {
  const t = useTranslations('admin');
  const authT = useTranslations('auth');
  return (
    <CodeField
      label={t('trades.appCode')}
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={6}
      value={value}
      onChange={(event) => onChange(event.target.value.replace(/\D/g, ''))}
      {...(error && { error: authT('signIn.codeError') })}
    />
  );
}

function LimitsForm({ trade }: { trade: AdminTrade }) {
  const t = useTranslations('admin');
  const action = useAction();
  const capEditable = trade.phase !== 'executed';
  const [cap, setCap] = useState('');
  const [level, setLevel] = useState('');
  const [loss, setLoss] = useState('');
  const [reason, setReason] = useState('');
  const [problems, setProblems] = useState<Record<string, boolean>>({});

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = {
      cap: cap.trim() !== '' && !isPositiveDecimal(cap.trim(), 6),
      level: level.trim() !== '' && !isPositiveDecimal(level.trim(), 10),
      loss: loss.trim() !== '' && !isPositiveDecimal(loss.trim(), 2),
      reason: !isReason(reason),
    };
    setProblems(found);
    if (Object.values(found).some(Boolean)) return;
    const ok = await action.run(
      (requestId) =>
        supabaseBrowser().rpc('update_trade_limits', {
          p_trade_id: trade.id,
          // An empty field keeps the current value: the database reads null that way.
          p_cap: (cap.trim() || null) as string,
          p_stop_loss_level: (level.trim() || null) as string,
          p_max_loss_percent: (loss.trim() || null) as string,
          p_reason: reason.trim(),
          p_request_id: requestId,
        }),
      () => t('trades.limits.done'),
    );
    if (ok) {
      setCap('');
      setLevel('');
      setLoss('');
      setReason('');
    }
  }

  return (
    <Section id="limits-title" title={t('trades.limits.title')} hint={t('trades.limits.hint')}>
      <OutcomeNotice outcome={action.outcome} />
      <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
        <p className="text-sm text-muted-foreground">{t('trades.limits.emptyHint')}</p>
        {capEditable && (
          <CodeField
            label={t('trades.limits.cap')}
            inputMode="decimal"
            value={cap}
            onChange={(event) => setCap(event.target.value)}
            {...(problems.cap && { error: t('errors.amount', { decimals: 6 }) })}
          />
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <CodeField
            label={t('trades.limits.level')}
            inputMode="decimal"
            value={level}
            onChange={(event) => setLevel(event.target.value)}
            {...(problems.level && { error: t('errors.amount', { decimals: 10 }) })}
          />
          <CodeField
            label={t('trades.limits.loss')}
            inputMode="decimal"
            value={loss}
            onChange={(event) => setLoss(event.target.value)}
            {...(problems.loss && { error: t('errors.amount', { decimals: 2 }) })}
          />
        </div>
        <ReasonField value={reason} onChange={setReason} error={Boolean(problems.reason)} />
        <div>
          <Button type="submit" busy={action.busy}>
            {t('trades.limits.submit')}
          </Button>
        </div>
      </form>
    </Section>
  );
}

function CloseEntryForm({ trade }: { trade: AdminTrade }) {
  const t = useTranslations('admin');
  const action = useAction();
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setReasonError(!isReason(reason));
    if (!isReason(reason)) return;
    await action.run(
      (requestId) =>
        supabaseBrowser().rpc('close_trade_entry', {
          p_trade_id: trade.id,
          p_reason: reason.trim(),
          p_request_id: requestId,
        }),
      () => t('trades.closeEntry.done'),
    );
  }

  return (
    <Section
      id="close-entry-title"
      title={t('trades.closeEntry.title')}
      hint={t('trades.closeEntry.hint')}
    >
      <OutcomeNotice outcome={action.outcome} />
      <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
        <ReasonField value={reason} onChange={setReason} error={reasonError} />
        <div>
          <Button type="submit" variant="secondary" busy={action.busy}>
            {t('trades.closeEntry.submit')}
          </Button>
        </div>
      </form>
    </Section>
  );
}

function ExecuteForm({ trade }: { trade: AdminTrade }) {
  const t = useTranslations('admin');
  const action = useAction();

  return (
    <Section id="execute-title" title={t('trades.execute.title')} hint={t('trades.execute.hint')}>
      <OutcomeNotice outcome={action.outcome} />
      <div>
        <Button
          variant="secondary"
          busy={action.busy}
          onClick={() =>
            action.run(
              (requestId) =>
                supabaseBrowser().rpc('mark_trade_executed', {
                  p_trade_id: trade.id,
                  p_request_id: requestId,
                }),
              () => t('trades.execute.done'),
            )
          }
        >
          {t('trades.execute.submit')}
        </Button>
      </div>
    </Section>
  );
}

function CancelForm({ trade }: { trade: AdminTrade }) {
  const t = useTranslations('admin');
  const action = useAction();
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [problems, setProblems] = useState({ reason: false, code: false });

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = { reason: !isReason(reason), code: !SIX_DIGITS.test(code) };
    setProblems(found);
    if (found.reason || found.code) return;

    if (!(await action.verifyCode(code))) return;
    let refunded = 0;
    await action.run(
      async (requestId) => {
        const result = await supabaseBrowser().rpc('cancel_trade', {
          p_trade_id: trade.id,
          p_reason: reason.trim(),
          p_request_id: requestId,
        });
        refunded = result.data ?? 0;
        return result;
      },
      () => t('trades.cancel.done', { count: refunded }),
    );
    setCode('');
  }

  return (
    <Section id="cancel-title" title={t('trades.cancel.title')} hint={t('trades.cancel.hint')}>
      <OutcomeNotice outcome={action.outcome} />
      <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
        <ReasonField value={reason} onChange={setReason} error={problems.reason} />
        <AppCodeField value={code} onChange={setCode} error={problems.code} />
        <div>
          <Button type="submit" variant="destructive" busy={action.busy}>
            {t('trades.cancel.submit')}
          </Button>
        </div>
      </form>
    </Section>
  );
}

/** What the admin can still do with a trade, by where it stands. */
export function TradeActions({ trade }: { trade: AdminTrade }) {
  const t = useTranslations('admin');
  const open = ['scheduled', 'accepting', 'entry_closed'].includes(trade.phase);
  const entryOpen = trade.phase === 'scheduled' || trade.phase === 'accepting';
  const executable = trade.phase === 'accepting' || trade.phase === 'entry_closed';

  if (!open && trade.phase !== 'executed') return null;

  return (
    <section aria-labelledby="actions-title" className="flex flex-col gap-3">
      <h2 id="actions-title" className="text-lg font-semibold">
        {t('trades.detail.actions')}
      </h2>
      <LimitsForm trade={trade} />
      {entryOpen && <CloseEntryForm trade={trade} />}
      {executable && <ExecuteForm trade={trade} />}
      {open && <CancelForm trade={trade} />}
    </section>
  );
}
