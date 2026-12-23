'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { verifyAppCode } from '@/components/auth/verify-app-code';
import { Amount } from '@/components/ui/amount';
import { Button } from '@/components/ui/button';
import { Notice, Tag } from '@/components/ui/display';
import { CodeField } from '@/components/ui/field';
import { Row } from '@/components/ui/list';
import { Link, useRouter } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import type { Database } from '@/types/database';
import { parseUsdt } from '@/lib/money';
import { supabaseBrowser } from '@/lib/supabase/browser';
import {
  checkAddress,
  endReasonKey,
  isCodeAnswer,
  isWithdrawAmount,
  withdrawErrorKey,
  type CodeAnswer,
  type WithdrawErrorKey,
} from '@/lib/wallet/withdraw';

import { LocalTime } from './local-time';
import { GroupedAddress } from './grouped-address';

type Preview = Database['public']['Functions']['preview_reviewed_withdrawal']['Returns'][number];

// What the database returns, with the columns that can be null marked so (the generated
// types cannot tell).
export type Limits = {
  open: boolean;
  paused: boolean;
  user_paused: boolean;
  address_locked: boolean;
  kyc_approved: boolean;
  available: string;
  min_amount: string | null;
  fee_percent: string | null;
  /** Null: no limit. */
  daily_amount_limit: string | null;
  daily_amount_used: string | null;
  daily_count_limit: number | null;
  daily_count_used: number | null;
  frozen_until: string | null;
};

export type AddressRow = {
  id: number;
  address: string;
  status: 'awaiting_email' | 'pending_review' | 'approved' | 'rejected' | 'cancelled' | 'replaced';
  is_change: boolean;
  created_at: string;
  reviewed_at: string | null;
  review_reason: string | null;
  frozen_until: string | null;
  code_expires_at: string | null;
};

export type WithdrawalRow = {
  id: number;
  address: string;
  amount: string;
  fee_percent: string;
  fee: string;
  net: string;
  status:
    | 'awaiting_email'
    | 'pending'
    | 'approved'
    | 'in_batch'
    | 'broadcast'
    | 'sent'
    | 'cancelled'
    | 'rejected';
  created_at: string;
  finished_at: string | null;
  end_reason: string | null;
  code_expires_at: string | null;
  /** Only once the withdrawal is sent. */
  tx_hash: string | null;
};

type Problem = WithdrawErrorKey | 'wrongAppCode' | 'tooMany';
const SIX_DIGITS = /^[0-9]{6}$/;

/** One action at a time: its own request id, its own answer. A new id after each success. */
function useWithdrawAction() {
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const router = useRouter();

  /** Checks a fresh authenticator code first: the database refuses these requests without one. */
  async function verifyCode(code: string) {
    setBusy(true);
    setProblem(null);
    const verified = await verifyAppCode(supabaseBrowser(), code);
    setBusy(false);
    if (verified === 'ok') return true;
    setProblem(verified === 'too-many' ? 'tooMany' : 'wrongAppCode');
    return false;
  }

  async function run(
    call: (requestId: string) => PromiseLike<{ error: { code?: string; hint?: string } | null }>,
  ) {
    setBusy(true);
    setProblem(null);
    const { error } = await call(requestId);
    setBusy(false);
    if (error) {
      setProblem(withdrawErrorKey(error));
      return false;
    }
    setRequestId(crypto.randomUUID());
    router.refresh();
    return true;
  }

  return { busy, setBusy, problem, setProblem, verifyCode, run, router };
}

function ProblemNotice({ problem }: { problem: Problem | null }) {
  const t = useTranslations('wallet.withdraw.errors');
  if (!problem) return null;
  return <Notice kind="error" title={t(problem)} />;
}

function AppCodeField({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  error: boolean;
}) {
  const t = useTranslations('wallet.withdraw');
  return (
    <CodeField
      label={t('appCode')}
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={6}
      value={value}
      onChange={(event) => onChange(event.target.value.replace(/\D/g, ''))}
      {...(error && { error: t('errors.sixDigits') })}
    />
  );
}

/** The six digits from the email that confirm a request, and a way to drop the request. */
function EmailCode({
  purpose,
  targetId,
  expiresAt,
  onCancel,
}: {
  purpose: 'withdrawal' | 'withdrawal_address';
  targetId: number;
  expiresAt: string | null;
  onCancel: () => Promise<unknown>;
}) {
  const t = useTranslations('wallet.withdraw');
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [code, setCode] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<Exclude<CodeAnswer, 'confirmed'> | 'generic' | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setInvalid(!SIX_DIGITS.test(code));
    if (!SIX_DIGITS.test(code)) return;
    setBusy(true);
    setAnswer(null);
    const { data, error } = await supabaseBrowser().rpc('confirm_email_code', {
      p_purpose: purpose,
      p_target_id: targetId,
      p_code: code,
    });
    setBusy(false);
    if (error || !isCodeAnswer(data)) {
      setAnswer('generic');
      return;
    }
    setCode('');
    if (data === 'confirmed') router.refresh();
    else {
      setAnswer(data);
      if (data !== 'wrong') router.refresh();
    }
  }

  return (
    <form className="flex flex-col gap-3" onSubmit={submit} noValidate data-testid="email-code">
      {answer && (
        <Notice
          kind="error"
          title={answer === 'generic' ? t('errors.generic') : t(`codeAnswers.${answer}`)}
        />
      )}
      <p className="text-muted-foreground">
        {expiresAt
          ? t.rich('emailCodeHint', { time: () => <LocalTime iso={expiresAt} locale={locale} /> })
          : t('emailCodeHintPlain')}
      </p>
      <CodeField
        label={t('emailCode')}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        value={code}
        onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
        {...(invalid && { error: t('errors.sixDigits') })}
      />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" busy={busy}>
          {t('confirmCode')}
        </Button>
        <Button
          variant="secondary"
          busy={busy}
          onClick={async () => {
            setBusy(true);
            await onCancel();
            setBusy(false);
          }}
        >
          {t('cancel')}
        </Button>
      </div>
    </form>
  );
}

/** The approved address, any request waiting, and the form to set or change it. */
export function AddressSection({
  rows,
  limits,
  hasAppCode,
}: {
  rows: AddressRow[];
  limits: Limits;
  hasAppCode: boolean;
}) {
  const t = useTranslations('wallet.withdraw.address');
  const locale = useLocale() as Locale;
  const action = useWithdrawAction();
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [problems, setProblems] = useState<{
    address: 'format' | 'checksum' | null;
    code: boolean;
  }>({ address: null, code: false });

  const frozenUntil = limits.frozen_until;
  const approved = rows.find((row) => row.status === 'approved');
  const open = rows.find(
    (row) => row.status === 'awaiting_email' || row.status === 'pending_review',
  );
  const ended =
    !open && rows[0] && ['rejected', 'cancelled'].includes(rows[0].status) ? rows[0] : null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const check = checkAddress(address);
    const found = { address: check === 'ok' ? null : check, code: !SIX_DIGITS.test(code) };
    setProblems(found);
    if (found.address || found.code) return;
    if (!(await action.verifyCode(code))) return;
    const ok = await action.run((requestId) =>
      supabaseBrowser().rpc('request_withdrawal_address', {
        p_address: address.trim(),
        p_request_id: requestId,
      }),
    );
    setCode('');
    if (ok) setAddress('');
  }

  const cancelOpen = (id: number) =>
    action.run(() =>
      supabaseBrowser().rpc('cancel_withdrawal_address_request', { p_address_id: id }),
    );

  return (
    <section aria-labelledby="address-title" className="flex flex-col gap-3">
      <h2 id="address-title" className="text-lg font-semibold">
        {t('title')}
      </h2>
      <ProblemNotice problem={action.problem} />
      {approved ? (
        <div className="flex flex-col gap-1 rounded-2xl bg-card p-4">
          <p className="text-sm text-muted-foreground">{t('network')}</p>
          <p dir="ltr" className="text-start" data-testid="withdraw-address">
            <GroupedAddress address={approved.address} />
          </p>
        </div>
      ) : (
        <p className="text-muted-foreground">{t('none')}</p>
      )}
      {frozenUntil && (
        <Notice title={t('frozenTitle')}>
          {t.rich('frozen', {
            time: () => <LocalTime iso={frozenUntil} locale={locale} />,
          })}
        </Notice>
      )}
      {ended?.status === 'rejected' && (
        <Notice kind="error" title={t('rejected')}>
          <bdi dir="ltr" className="font-mono break-all">
            {ended.address}
          </bdi>
          {ended.review_reason && <p>{ended.review_reason}</p>}
        </Notice>
      )}
      {open ? (
        <div
          className="flex flex-col gap-3 rounded-2xl bg-card p-4"
          data-testid="address-request"
          data-status={open.status}
        >
          <p className="font-semibold">
            {open.status === 'awaiting_email' ? t('awaitingEmail') : t('pendingReview')}
          </p>
          <p dir="ltr" className="font-mono break-all">
            {open.address}
          </p>
          {open.status === 'awaiting_email' ? (
            <EmailCode
              purpose="withdrawal_address"
              targetId={open.id}
              expiresAt={open.code_expires_at}
              onCancel={() => cancelOpen(open.id)}
            />
          ) : (
            <div>
              <Button variant="secondary" busy={action.busy} onClick={() => cancelOpen(open.id)}>
                {t('cancel')}
              </Button>
            </div>
          )}
        </div>
      ) : limits.address_locked ? (
        <Notice title={t('locked')} />
      ) : (
        hasAppCode && (
          <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
            <CodeField
              label={approved ? t('newChange') : t('new')}
              hint={t('newHint')}
              placeholder="0x…"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              {...(problems.address && { error: t(problems.address) })}
            />
            {approved && <p className="text-sm text-muted-foreground">{t('changeNote')}</p>}
            <AppCodeField value={code} onChange={setCode} error={problems.code} />
            <div>
              <Button type="submit" busy={action.busy}>
                {approved ? t('submitChange') : t('submitFirst')}
              </Button>
            </div>
          </form>
        )
      )}
    </section>
  );
}

/** Why a withdrawal cannot be asked for now, in the order the database checks. */
function blockedBy(limits: Limits, hasAppCode: boolean, address: string | null) {
  if (limits.paused) return 'paused';
  if (limits.user_paused) return 'userPaused';
  if (!limits.kyc_approved) return 'kyc';
  if (!address) return 'noAddress';
  if (limits.frozen_until) return 'frozen';
  if (!hasAppCode) return 'twoFactor';
  return null;
}

/** The amount, then its fee and what arrives from the database, then the two codes. */
export function WithdrawForm({
  limits,
  hasAppCode,
  address,
}: {
  limits: Limits;
  hasAppCode: boolean;
  address: string | null;
}) {
  const t = useTranslations('wallet.withdraw.request');
  const action = useWithdrawAction();
  const [amount, setAmount] = useState('');
  const [code, setCode] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [problems, setProblems] = useState({ amount: false, code: false });
  const [done, setDone] = useState(false);
  const blocked = blockedBy(limits, hasAppCode, address);

  async function review(event: FormEvent) {
    event.preventDefault();
    setDone(false);
    const invalid = !isWithdrawAmount(amount);
    setProblems({ amount: invalid, code: false });
    if (invalid) return;
    action.setBusy(true);
    action.setProblem(null);
    const { data, error } = await supabaseBrowser().rpc('preview_reviewed_withdrawal', {
      p_amount: amount.trim(),
    });
    action.setBusy(false);
    if (error || !data?.[0]) {
      action.setProblem(withdrawErrorKey(error));
      return;
    }
    setPreview(data[0]);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!preview) return;
    const invalid = !SIX_DIGITS.test(code);
    setProblems({ amount: false, code: invalid });
    if (invalid) return;
    if (!(await action.verifyCode(code))) return;
    const ok = await action.run((requestId) =>
      supabaseBrowser().rpc('request_reviewed_withdrawal', {
        p_amount: preview.amount,
        p_request_id: requestId,
        p_address: preview.address,
        p_fee_percent: preview.fee_percent,
      }),
    );
    setCode('');
    if (ok) {
      setPreview(null);
      setAmount('');
      setDone(true);
    }
  }

  return (
    <section aria-labelledby="request-title" className="flex flex-col gap-3">
      <h2 id="request-title" className="text-lg font-semibold">
        {t('title')}
      </h2>
      <div className="divide-y rounded-2xl bg-card px-4">
        <Row label={t('available')}>
          <Amount value={parseUsdt(limits.available)} />
        </Row>
        {limits.daily_amount_limit && (
          <Row label={t('todayAmount')} note={t('daysNote')}>
            <span data-testid="today-amount">
              <Amount value={parseUsdt(limits.daily_amount_used ?? '0')} /> /{' '}
              <Amount value={parseUsdt(limits.daily_amount_limit)} />
            </span>
          </Row>
        )}
        {limits.daily_count_limit !== null && (
          <Row label={t('todayCount')}>
            <bdi dir="ltr" className="tabular-nums" data-testid="today-count">
              {limits.daily_count_used} / {limits.daily_count_limit}
            </bdi>
          </Row>
        )}
      </div>
      {done && <Notice title={t('done')} />}
      <ProblemNotice problem={action.problem} />
      {blocked ? (
        <Notice title={t(`blocked.${blocked}`)}>
          {blocked === 'kyc' && (
            <Link
              href="/account/settings/identity"
              className="inline-flex min-h-11 items-center underline underline-offset-4"
              data-testid="kyc-link"
            >
              {t('kycLink')}
            </Link>
          )}
        </Notice>
      ) : !preview ? (
        <form className="flex flex-col gap-3" onSubmit={review} noValidate>
          <CodeField
            label={t('amount')}
            hint={t('amountHint', { min: limits.min_amount ?? '', fee: limits.fee_percent ?? '' })}
            inputMode="decimal"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            {...(problems.amount && { error: t('amountError') })}
          />
          <div>
            <Button type="submit" busy={action.busy}>
              {t('review')}
            </Button>
          </div>
        </form>
      ) : (
        <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
          <div className="divide-y rounded-2xl bg-card px-4" data-testid="withdraw-preview">
            <Row label={t('amountLabel')}>
              <Amount value={parseUsdt(preview.amount)} />
            </Row>
            <Row label={t('fee', { percent: preview.fee_percent })}>
              <span data-testid="preview-fee">
                <Amount value={parseUsdt(preview.fee)} />
              </span>
            </Row>
            <Row label={t('net')}>
              <span className="font-semibold" data-testid="preview-net">
                <Amount value={parseUsdt(preview.net)} />
              </span>
            </Row>
            <Row label={t('to')}>
              <bdi dir="ltr" className="font-mono text-sm break-all">
                {preview.address}
              </bdi>
            </Row>
          </div>
          <AppCodeField value={code} onChange={setCode} error={problems.code} />
          <div className="flex flex-wrap gap-3">
            <Button type="submit" busy={action.busy}>
              {t('submit')}
            </Button>
            <Button variant="secondary" onClick={() => setPreview(null)}>
              {t('change')}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

/** Every withdrawal, newest first; one waiting for its code or for approval can be cancelled. */
export function MyWithdrawals({ rows }: { rows: WithdrawalRow[] }) {
  const t = useTranslations('wallet.withdraw.mine');
  const locale = useLocale() as Locale;
  const action = useWithdrawAction();

  const cancel = (id: number) =>
    action.run(() => supabaseBrowser().rpc('cancel_withdrawal', { p_withdrawal_id: id }));

  return (
    <section aria-labelledby="mine-title" className="flex flex-col gap-3">
      <h2 id="mine-title" className="text-lg font-semibold">
        {t('title')}
      </h2>
      <ProblemNotice problem={action.problem} />
      {rows.length === 0 ? (
        <p className="text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((row) => {
            const ended = endReasonKey(row.end_reason);
            return (
              <li
                key={row.id}
                className="flex flex-col gap-2 rounded-2xl bg-card p-4"
                data-testid="withdrawal"
                data-id={row.id}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">
                    <Amount value={parseUsdt(row.amount)} />
                  </span>
                  <span data-testid="withdrawal-status" data-status={row.status}>
                    <Tag>{t(`status.${row.status}`)}</Tag>
                  </span>
                </div>
                <div className="divide-y">
                  <Row label={t('fee', { percent: row.fee_percent })}>
                    <Amount value={parseUsdt(row.fee)} />
                  </Row>
                  <Row label={t('net')}>
                    <span data-testid="withdrawal-net">
                      <Amount value={parseUsdt(row.net)} />
                    </span>
                  </Row>
                  <Row label={t('to')}>
                    <bdi dir="ltr" className="font-mono text-sm break-all">
                      {row.address}
                    </bdi>
                  </Row>
                  <Row label={t('requested')}>
                    <LocalTime iso={row.created_at} locale={locale} />
                  </Row>
                </div>
                {ended && <p className="text-sm text-muted-foreground">{t(`ended.${ended}`)}</p>}
                {row.status === 'rejected' && row.end_reason && (
                  <p className="text-sm text-muted-foreground" data-testid="withdrawal-reason">
                    {t('rejectedReason', { reason: row.end_reason })}
                  </p>
                )}
                {row.status === 'sent' && row.tx_hash && (
                  <a
                    href={`https://bscscan.com/tx/${row.tx_hash}`}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex min-h-11 max-w-full flex-wrap items-center gap-x-2 underline underline-offset-4"
                    data-testid="withdrawal-tx"
                  >
                    {t('txid')}:{' '}
                    <bdi dir="ltr" className="font-mono text-sm wrap-anywhere">
                      {row.tx_hash.slice(0, 10)}…{row.tx_hash.slice(-8)}
                    </bdi>
                  </a>
                )}
                {row.status === 'awaiting_email' && (
                  <EmailCode
                    purpose="withdrawal"
                    targetId={row.id}
                    expiresAt={row.code_expires_at}
                    onCancel={() => cancel(row.id)}
                  />
                )}
                {row.status === 'pending' && (
                  <div>
                    <Button variant="secondary" busy={action.busy} onClick={() => cancel(row.id)}>
                      {t('cancel')}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
