'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState, type FormEvent, type ReactNode } from 'react';

import { verifyAppCode } from '@/components/auth/verify-app-code';
import { Amount } from '@/components/ui/amount';
import { Button } from '@/components/ui/button';
import { DataTable, Notice, Tag } from '@/components/ui/display';
import { Checkbox, CodeField, SelectField, TextAreaField, TextField } from '@/components/ui/field';
import { Row } from '@/components/ui/list';
import { LocalTime } from '@/components/wallet/local-time';
import { useRouter } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import type { AdminWithdrawal, AdminWithdrawalBatch } from '@/lib/admin/load';
import { isReason } from '@/lib/admin/trades';
import {
  batchFileName,
  MAX_CHOSEN,
  parseTxidFile,
  readTxHash,
  SHOW_DETAIL,
  shortFingerprint,
  withdrawalErrorKey,
  type TxidItem,
  type WithdrawalErrorKey,
} from '@/lib/admin/withdrawals';
import { parseUsdt } from '@/lib/money';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { AppCodeField, SIX_DIGITS, Section } from './trade-actions';

type Problem = WithdrawalErrorKey | 'wrongAppCode' | 'tooMany';
type Outcome = { kind: 'done'; text: string } | { kind: 'error'; key: Problem; detail?: string };
type CallError = { code?: string; message?: string; hint?: string } | null;

/** One action: its own request id, its own answer, a fresh code checked first. */
export function useWithdrawalAction() {
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const router = useRouter();

  /**
   * Checks the six digits, then runs the call. The database refuses every one of these
   * actions without a fresh two-factor code.
   */
  async function run<T>(
    code: string,
    call: (requestId: string) => PromiseLike<{ data: T | null; error: CallError }>,
    done: (data: T | null) => string,
  ): Promise<boolean> {
    setBusy(true);
    setOutcome(null);
    const verified = await verifyAppCode(supabaseBrowser(), code);
    if (verified !== 'ok') {
      setBusy(false);
      setOutcome({ kind: 'error', key: verified === 'too-many' ? 'tooMany' : 'wrongAppCode' });
      return false;
    }
    const { data, error } = await call(requestId);
    setBusy(false);
    if (error) {
      setOutcome({
        kind: 'error',
        key: withdrawalErrorKey(error),
        ...(error.message && { detail: error.message }),
      });
      return false;
    }
    setOutcome({ kind: 'done', text: done(data) });
    setRequestId(crypto.randomUUID());
    router.refresh();
    return true;
  }

  return { busy, outcome, setOutcome, run };
}

export function WithdrawalNotice({ outcome }: { outcome: Outcome | null }) {
  const t = useTranslations('admin.withdrawals.errors');
  if (!outcome) return null;
  if (outcome.kind === 'done') return <Notice title={outcome.text} />;
  return (
    <Notice kind="error" title={t(outcome.key)}>
      {SHOW_DETAIL.has(outcome.key as WithdrawalErrorKey) && outcome.detail && (
        <bdi dir="ltr">{outcome.detail}</bdi>
      )}
    </Notice>
  );
}

/** The reason and the code an action asks for, checked before anything is sent. */
function useCodeAndReason(needsReason: boolean) {
  const [code, setCode] = useState('');
  const [reason, setReason] = useState('');
  const [problems, setProblems] = useState({ code: false, reason: false });
  function check() {
    const found = { code: !SIX_DIGITS.test(code), reason: needsReason && !isReason(reason) };
    setProblems(found);
    return !found.code && !found.reason;
  }
  function clear() {
    setCode('');
    setReason('');
  }
  return { code, setCode, reason, setReason, problems, check, clear };
}

function ReasonInput({
  label,
  value,
  onChange,
  error,
}: {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  error: boolean;
}) {
  const t = useTranslations('admin');
  return (
    <TextField
      label={label ?? t('trades.reason')}
      hint={t('trades.reasonHint')}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      {...(error && { error: t('withdrawals.errors.reason') })}
    />
  );
}

export function TxLink({ hash }: { hash: string }) {
  const t = useTranslations('admin.withdrawals.row');
  return (
    <a
      href={`https://bscscan.com/tx/${hash}`}
      target="_blank"
      rel="noreferrer noopener"
      className="inline-flex min-h-11 items-center underline underline-offset-4"
    >
      <span className="sr-only">{t('viewTx')}: </span>
      <bdi dir="ltr" className="font-mono text-sm">
        {hash.slice(0, 10)}…{hash.slice(-8)}
      </bdi>
    </a>
  );
}

/** What the admin needs to judge one withdrawal. */
function WithdrawalCard({
  row,
  children,
  aside,
}: {
  row: AdminWithdrawal;
  children?: ReactNode;
  aside?: ReactNode;
}) {
  const t = useTranslations('admin.withdrawals');
  const levels = useTranslations('admin.levels.levelNames');
  const locale = useLocale() as Locale;
  return (
    <li
      className="flex flex-col gap-2 rounded-xl bg-card p-4"
      data-testid="admin-withdrawal"
      data-id={row.id}
      data-status={row.status}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        {aside}
        <span className="font-semibold">
          #{row.id} · <bdi dir="ltr">{row.email}</bdi>
        </span>
        <span className="inline-flex flex-wrap gap-1">
          <Tag>{t(`status.${row.status as 'pending'}`)}</Tag>
          <Tag>{levels(row.user_level as 'bronze')}</Tag>
          {row.priority && <Tag>{t('row.priority')}</Tag>}
          {row.kyc_status !== 'approved' && <Tag>{t('row.kycMissing')}</Tag>}
          {row.user_paused && <Tag>{t('row.userPaused')}</Tag>}
          {row.user_frozen && <Tag>{t('row.userFrozen')}</Tag>}
          {row.address_set_by_admin && (
            <span data-testid="address-set-by-admin">
              <Tag>{t('row.setByAdmin')}</Tag>
            </span>
          )}
          {row.batch_id !== null && <Tag>{t('row.batch', { id: row.batch_id })}</Tag>}
        </span>
      </div>
      <div className="divide-y">
        <Row label={t('row.amount')}>
          <Amount value={parseUsdt(row.amount)} />
        </Row>
        <Row label={t('row.fee')}>
          <Amount value={parseUsdt(row.fee)} />
        </Row>
        <Row label={t('row.net')}>
          <span className="font-semibold" data-testid="admin-withdrawal-net">
            <Amount value={parseUsdt(row.net)} />
          </span>
        </Row>
        <Row label={t('row.to')}>
          <bdi dir="ltr" className="font-mono text-sm break-all">
            {row.address}
          </bdi>
        </Row>
        <Row label={t('row.addressSince')}>
          <LocalTime iso={row.address_since} locale={locale} />
        </Row>
        <Row label={t('row.requested')}>
          <LocalTime iso={row.created_at} locale={locale} />
        </Row>
        {row.tx_hash && (
          <Row label={t('row.txid')}>
            <TxLink hash={row.tx_hash} />
          </Row>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        {t('row.sentBefore', { count: row.sent_before })}
      </p>
      {row.problem && (
        <Notice kind="error" title={t(`problem.${row.problem as 'failed'}`)}>
          {row.problem_detail && <bdi dir="ltr">{row.problem_detail}</bdi>}
        </Notice>
      )}
      {children}
    </li>
  );
}

/** Choosing several withdrawals, at most as many as the database takes at once. */
function useChoice(rows: readonly AdminWithdrawal[]) {
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set());
  // Rows that left the list (after a refresh) are no longer chosen.
  const ids = chosen.size ? [...chosen].filter((id) => rows.some((row) => row.id === id)) : [];
  const all = rows.slice(0, MAX_CHOSEN);
  return {
    ids,
    has: (id: number) => chosen.has(id),
    toggle: (id: number) =>
      setChosen((before) => {
        const next = new Set(before);
        if (!next.delete(id) && next.size < MAX_CHOSEN) next.add(id);
        return next;
      }),
    allChosen: all.length > 0 && all.every((row) => chosen.has(row.id)),
    toggleAll: () =>
      setChosen((before) =>
        all.every((row) => before.has(row.id)) ? new Set() : new Set(all.map((row) => row.id)),
      ),
    clear: () => setChosen(new Set()),
  };
}

function ChooseAll({ choice, count }: { choice: ReturnType<typeof useChoice>; count: number }) {
  const t = useTranslations('admin.withdrawals.review');
  if (count < 2) return null;
  return (
    <Checkbox
      label={t('selectAll', { count: Math.min(count, MAX_CHOSEN) })}
      checked={choice.allChosen}
      onChange={choice.toggleAll}
    />
  );
}

function ChooseOne({ choice, id }: { choice: ReturnType<typeof useChoice>; id: number }) {
  const t = useTranslations('admin.withdrawals.review');
  return (
    <span className="[&_span]:sr-only" data-testid="choose-withdrawal">
      <Checkbox
        label={t('select', { id })}
        checked={choice.has(id)}
        onChange={() => choice.toggle(id)}
      />
    </span>
  );
}

/**
 * Approves or rejects the chosen withdrawals: waiting ones, or approved ones not yet in a
 * batch (rejecting only).
 */
function Decide({
  ids,
  canApprove,
  onDone,
}: {
  ids: number[];
  canApprove: boolean;
  onDone: () => void;
}) {
  const t = useTranslations('admin.withdrawals');
  const action = useWithdrawalAction();
  const form = useCodeAndReason(false);
  const [rejecting, setRejecting] = useState(!canApprove);
  const [reasonError, setReasonError] = useState(false);

  async function submit(approve: boolean) {
    action.setOutcome(null);
    if (ids.length === 0) {
      action.setOutcome({ kind: 'error', key: 'noneChosen' });
      return;
    }
    const badReason = !approve && !isReason(form.reason);
    setReasonError(badReason);
    if (!form.check() || badReason) return;
    const ok = await action.run(
      form.code,
      (requestId) =>
        supabaseBrowser().rpc('review_withdrawals', {
          p_withdrawal_ids: ids,
          p_approve: approve,
          // Only a rejection keeps a reason; the database reads an empty one as none.
          p_reason: approve ? '' : form.reason.trim(),
          p_request_id: requestId,
        }),
      (count) => t(approve ? 'review.approved' : 'review.rejected', { count: count ?? 0 }),
    );
    if (ok) {
      form.clear();
      onDone();
    }
  }

  return (
    <form
      className="flex flex-col gap-3"
      noValidate
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void submit(!rejecting);
      }}
    >
      <WithdrawalNotice outcome={action.outcome} />
      {rejecting && (
        <ReasonInput
          label={t('review.rejectReason')}
          value={form.reason}
          onChange={form.setReason}
          error={reasonError}
        />
      )}
      <AppCodeField value={form.code} onChange={form.setCode} error={form.problems.code} />
      <div className="flex flex-wrap gap-2">
        {canApprove && !rejecting && (
          <Button type="submit" busy={action.busy} data-testid="approve-withdrawals">
            {t('review.approve', { count: ids.length })}
          </Button>
        )}
        {rejecting ? (
          <>
            <Button
              type="submit"
              variant="destructive"
              busy={action.busy}
              data-testid="reject-withdrawals"
            >
              {t('review.reject', { count: ids.length })}
            </Button>
            {canApprove && (
              <Button variant="secondary" onClick={() => setRejecting(false)}>
                {t('review.approve', { count: ids.length })}
              </Button>
            )}
          </>
        ) : (
          <Button variant="secondary" onClick={() => setRejecting(true)}>
            {t('review.reject', { count: ids.length })}
          </Button>
        )}
      </div>
    </form>
  );
}

export function ReviewQueue({ rows }: { rows: AdminWithdrawal[] }) {
  const t = useTranslations('admin.withdrawals.review');
  const choice = useChoice(rows);
  return (
    <Section id="review-title" title={t('title')} hint={t('hint')}>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">{t('empty')}</p>
      ) : (
        <>
          <ChooseAll choice={choice} count={rows.length} />
          <ul className="flex flex-col gap-3">
            {rows.map((row) => (
              <WithdrawalCard
                key={row.id}
                row={row}
                aside={<ChooseOne choice={choice} id={row.id} />}
              />
            ))}
          </ul>
          <Decide ids={choice.ids} canApprove onDone={choice.clear} />
        </>
      )}
    </Section>
  );
}

/** Approved withdrawals: make a batch of the chosen ones, or still reject them. */
export function BatchMaker({ rows }: { rows: AdminWithdrawal[] }) {
  const t = useTranslations('admin.withdrawals.batch');
  const choice = useChoice(rows);
  const action = useWithdrawalAction();
  const form = useCodeAndReason(false);

  async function make(event: FormEvent) {
    event.preventDefault();
    action.setOutcome(null);
    if (choice.ids.length === 0) {
      action.setOutcome({ kind: 'error', key: 'noneChosen' });
      return;
    }
    if (!form.check()) return;
    const ok = await action.run(
      form.code,
      (requestId) =>
        supabaseBrowser().rpc('create_withdrawal_batch', {
          p_withdrawal_ids: choice.ids,
          p_request_id: requestId,
        }),
      (id) => t('made', { id: id ?? 0 }),
    );
    if (ok) {
      form.clear();
      choice.clear();
    }
  }

  return (
    <Section id="batch-title" title={t('title')} hint={t('hint')}>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">{t('empty')}</p>
      ) : (
        <>
          <ChooseAll choice={choice} count={rows.length} />
          <ul className="flex flex-col gap-3">
            {rows.map((row) => (
              <WithdrawalCard
                key={row.id}
                row={row}
                aside={<ChooseOne choice={choice} id={row.id} />}
              />
            ))}
          </ul>
          <form className="flex flex-col gap-3" noValidate onSubmit={make}>
            <WithdrawalNotice outcome={action.outcome} />
            <AppCodeField value={form.code} onChange={form.setCode} error={form.problems.code} />
            <div>
              <Button type="submit" busy={action.busy} data-testid="make-batch">
                {t('make', { count: choice.ids.length })}
              </Button>
            </div>
          </form>
          <p className="text-sm text-muted-foreground">{t('reject')}</p>
          <Decide ids={choice.ids} canApprove={false} onDone={choice.clear} />
        </>
      )}
    </Section>
  );
}

/** Withdrawals in a batch or on the network; a failed or unseen one can go back to approved. */
export function InFlight({ rows }: { rows: AdminWithdrawal[] }) {
  const t = useTranslations('admin.withdrawals.inFlight');
  return (
    <Section id="in-flight-title" title={t('title')} hint={t('hint')}>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((row) => (
            <WithdrawalCard key={row.id} row={row}>
              {(row.problem === 'failed' || row.problem === 'not_seen') && (
                <ReturnForm id={row.id} />
              )}
            </WithdrawalCard>
          ))}
        </ul>
      )}
    </Section>
  );
}

function ReturnForm({ id }: { id: number }) {
  const t = useTranslations('admin.withdrawals');
  const action = useWithdrawalAction();
  const form = useCodeAndReason(true);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!form.check()) return;
    const ok = await action.run(
      form.code,
      (requestId) =>
        supabaseBrowser().rpc('return_withdrawal', {
          p_withdrawal_id: id,
          p_reason: form.reason.trim(),
          p_request_id: requestId,
        }),
      () => t('return.done', { id }),
    );
    if (ok) form.clear();
  }

  return (
    <form className="flex flex-col gap-3 border-t pt-3" noValidate onSubmit={submit}>
      <h4 className="font-semibold">{t('return.title')}</h4>
      <p className="text-sm text-muted-foreground">{t('return.hint')}</p>
      <WithdrawalNotice outcome={action.outcome} />
      <ReasonInput value={form.reason} onChange={form.setReason} error={form.problems.reason} />
      <AppCodeField value={form.code} onChange={form.setCode} error={form.problems.code} />
      <div>
        <Button type="submit" variant="secondary" busy={action.busy}>
          {t('return.submit', { id })}
        </Button>
      </div>
    </form>
  );
}

type TxidProblem = 'header' | 'empty' | 'line' | 'duplicate' | 'single' | 'both';

/** The TxIDs of a batch from the wallet tool's results file, or one sent by hand. */
export function TxidForm() {
  const t = useTranslations('admin.withdrawals.txids');
  const action = useWithdrawalAction();
  const form = useCodeAndReason(false);
  const [text, setText] = useState('');
  const [singleId, setSingleId] = useState('');
  const [singleHash, setSingleHash] = useState('');
  const [problem, setProblem] = useState<{ key: TxidProblem; line?: number } | null>(null);

  function read(): TxidItem[] | null {
    const single = singleId.trim() !== '' || singleHash.trim() !== '';
    if (single && text.trim() !== '') return fail('both');
    if (single) {
      const hash = readTxHash(singleHash);
      if (!/^[1-9][0-9]{0,17}$/.test(singleId.trim()) || !hash) return fail('single');
      return [{ withdrawal_id: Number(singleId.trim()), tx_hash: hash }];
    }
    const parsed = parseTxidFile(text);
    if (!parsed.ok) return fail(parsed.problem, parsed.line);
    return parsed.items;
  }

  function fail(key: TxidProblem, line?: number): null {
    setProblem(line === undefined ? { key } : { key, line });
    return null;
  }

  const preview = (() => {
    const parsed = text.trim() ? parseTxidFile(text) : null;
    return parsed?.ok ? parsed.items.length : 0;
  })();

  async function submit(event: FormEvent) {
    event.preventDefault();
    setProblem(null);
    const items = read();
    if (!form.check() || !items) return;
    const ok = await action.run(
      form.code,
      (requestId) =>
        supabaseBrowser().rpc('record_withdrawal_txids', {
          p_items: items,
          p_request_id: requestId,
        }),
      (count) => t('recorded', { count: count ?? 0 }),
    );
    if (ok) {
      form.clear();
      setText('');
      setSingleId('');
      setSingleHash('');
    }
  }

  return (
    <Section id="txids-title" title={t('title')} hint={t('hint')}>
      <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
        <WithdrawalNotice outcome={action.outcome} />
        {problem && (
          <Notice kind="error" title={t(`problems.${problem.key}`, { line: problem.line ?? 0 })} />
        )}
        <label className="flex flex-col gap-2">
          <span className="font-semibold">{t('file')}</span>
          <input
            type="file"
            accept=".csv,text/csv,text/plain"
            className="min-h-11"
            data-testid="txid-file"
            onChange={async (event) => {
              const file = event.target.files?.[0];
              if (file) setText(await file.text());
            }}
          />
        </label>
        <TextAreaField
          label={t('paste')}
          value={text}
          rows={4}
          dir="ltr"
          className="font-mono text-sm"
          data-testid="txid-text"
          onChange={(event) => setText(event.target.value)}
        />
        {preview > 0 && (
          <p className="text-sm" data-testid="txid-preview">
            {t('preview', { count: preview })}
          </p>
        )}
        <fieldset className="flex flex-col gap-3">
          <legend className="font-semibold">{t('single')}</legend>
          <CodeField
            label={t('withdrawalId')}
            inputMode="numeric"
            value={singleId}
            onChange={(event) => setSingleId(event.target.value.replace(/\D/g, ''))}
          />
          <CodeField
            label={t('txid')}
            dir="ltr"
            spellCheck={false}
            value={singleHash}
            onChange={(event) => setSingleHash(event.target.value)}
          />
        </fieldset>
        <AppCodeField value={form.code} onChange={form.setCode} error={form.problems.code} />
        <div>
          <Button type="submit" busy={action.busy} data-testid="record-txids">
            {t('submit')}
          </Button>
        </div>
      </form>
    </Section>
  );
}

/** The batches: each one's file, its fingerprint, and where its withdrawals are. */
export function BatchList({ batches }: { batches: AdminWithdrawalBatch[] }) {
  const t = useTranslations('admin.withdrawals.batches');
  const locale = useLocale() as Locale;
  const [failed, setFailed] = useState(false);

  async function download(id: number) {
    setFailed(false);
    const { data, error } = await supabaseBrowser().rpc('admin_withdrawal_batch_csv', {
      p_batch_id: id,
    });
    if (error || data === null) {
      setFailed(true);
      return;
    }
    // The file exactly as the database made it: its sha256 is the fingerprint.
    const url = URL.createObjectURL(new Blob([data], { type: 'text/csv' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = batchFileName(id);
    link.click();
    URL.revokeObjectURL(url);
  }

  const cancellable = batches.filter((batch) => batch.waiting > 0);

  return (
    <Section id="batches-title" title={t('title')} hint={t('list')}>
      {failed && <Notice kind="error" title={t('downloadFailed')} />}
      {batches.length === 0 ? (
        <p className="text-muted-foreground">{t('empty')}</p>
      ) : (
        <DataTable
          caption={t('list')}
          columns={[
            { key: 'id', label: t('columns.id') },
            { key: 'created', label: t('columns.created'), date: true },
            { key: 'items', label: t('columns.items'), numeric: true },
            { key: 'total', label: t('columns.total'), numeric: true },
            { key: 'fingerprint', label: t('columns.fingerprint') },
            { key: 'progress', label: t('columns.progress') },
          ]}
          rows={batches.map((batch) => ({
            id: String(batch.id),
            cells: {
              id: (
                <Button
                  variant="plain"
                  data-testid="download-batch"
                  onClick={() => void download(batch.id)}
                >
                  {t('download', { id: batch.id })}
                </Button>
              ),
              created: <LocalTime iso={batch.created_at} locale={locale} />,
              items: batch.items,
              total: <Amount value={parseUsdt(batch.total)} />,
              fingerprint: (
                <bdi dir="ltr" className="font-mono text-sm" data-testid="batch-fingerprint">
                  {shortFingerprint(batch.fingerprint)}
                </bdi>
              ),
              progress: t('progress', {
                waiting: batch.waiting,
                broadcast: batch.broadcast,
                sent: batch.sent,
              }),
            },
          }))}
        />
      )}
      {cancellable.length > 0 && <CancelBatch batches={cancellable} />}
    </Section>
  );
}

function CancelBatch({ batches }: { batches: AdminWithdrawalBatch[] }) {
  const t = useTranslations('admin.withdrawals.batches');
  const action = useWithdrawalAction();
  const form = useCodeAndReason(true);
  const [batchId, setBatchId] = useState(String(batches[0]?.id ?? ''));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!form.check()) return;
    const id = Number(batchId);
    const ok = await action.run(
      form.code,
      (requestId) =>
        supabaseBrowser().rpc('cancel_withdrawal_batch', {
          p_batch_id: id,
          p_reason: form.reason.trim(),
          p_request_id: requestId,
        }),
      (count) => t('cancelled', { count: count ?? 0 }),
    );
    if (ok) form.clear();
  }

  return (
    <form className="flex flex-col gap-3 border-t pt-3" noValidate onSubmit={submit}>
      <h4 className="font-semibold">{t('cancelTitle')}</h4>
      <p className="text-sm text-muted-foreground">{t('cancelHint')}</p>
      <WithdrawalNotice outcome={action.outcome} />
      <SelectField
        label={t('cancelBatch')}
        value={batchId}
        onChange={(event) => setBatchId(event.target.value)}
      >
        {batches.map((batch) => (
          <option key={batch.id} value={batch.id}>
            {batch.id}
          </option>
        ))}
      </SelectField>
      <ReasonInput value={form.reason} onChange={form.setReason} error={form.problems.reason} />
      <AppCodeField value={form.code} onChange={form.setCode} error={form.problems.code} />
      <div>
        <Button type="submit" variant="destructive" busy={action.busy}>
          {t('cancel')}
        </Button>
      </div>
    </form>
  );
}

export { ReasonInput, useCodeAndReason };
