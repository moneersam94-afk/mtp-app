'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { DataTable, Tag } from '@/components/ui/display';
import { Checkbox, CodeField, TextField } from '@/components/ui/field';
import { Row } from '@/components/ui/list';
import { LocalTime } from '@/components/wallet/local-time';
import type { Locale } from '@/i18n/routing';
import type { AdminAddressRequest, WithdrawalControls } from '@/lib/admin/load';
import { isPositiveDecimal } from '@/lib/admin/trades';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { useReady } from '@/lib/use-ready';
import { checkAddress } from '@/lib/wallet/withdraw';

import { AppCodeField, Section } from './trade-actions';
import {
  ReasonInput,
  useCodeAndReason,
  useWithdrawalAction,
  WithdrawalNotice,
} from './withdrawal-actions';

/** One address request: approve it (a fresh code) or reject it (a reason the user sees). */
function AddressRequest({ request }: { request: AdminAddressRequest }) {
  const t = useTranslations('admin.withdrawals.addresses');
  const locale = useLocale() as Locale;
  const action = useWithdrawalAction();
  const form = useCodeAndReason(false);
  const [rejecting, setRejecting] = useState(false);
  const [reasonError, setReasonError] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const badReason = rejecting && form.reason.trim().length < 3;
    setReasonError(badReason);
    if (!form.check() || badReason) return;
    await action.run(
      form.code,
      (requestId) =>
        supabaseBrowser().rpc('review_withdrawal_address', {
          p_address_id: request.id,
          p_approve: !rejecting,
          p_reason: rejecting ? form.reason.trim() : '',
          p_request_id: requestId,
        }),
      () => t(rejecting ? 'rejected' : 'approved'),
    );
  }

  return (
    <li
      className="flex flex-col gap-2 rounded-xl bg-card p-4"
      data-testid="address-request"
      data-id={request.id}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">
          <bdi dir="ltr">{request.email}</bdi>
        </span>
        <Tag>{request.is_change ? t('change') : t('first')}</Tag>
      </div>
      <div className="divide-y">
        <Row label={t('new')}>
          <bdi dir="ltr" className="font-mono text-sm break-all">
            {request.address}
          </bdi>
        </Row>
        <Row label={t('current')}>
          {request.current_address ? (
            <bdi dir="ltr" className="font-mono text-sm break-all">
              {request.current_address}
            </bdi>
          ) : (
            t('none')
          )}
        </Row>
        <Row label={t('requested')}>
          <LocalTime iso={request.created_at} locale={locale} />
        </Row>
      </div>
      <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
        <WithdrawalNotice outcome={action.outcome} />
        {rejecting && (
          <ReasonInput
            label={t('rejectReason')}
            value={form.reason}
            onChange={form.setReason}
            error={reasonError}
          />
        )}
        <AppCodeField value={form.code} onChange={form.setCode} error={form.problems.code} />
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            variant={rejecting ? 'destructive' : 'primary'}
            busy={action.busy}
            data-testid={rejecting ? 'reject-address' : 'approve-address'}
          >
            {rejecting ? t('reject') : t('approve')}
          </Button>
          <Button variant="secondary" onClick={() => setRejecting(!rejecting)}>
            {rejecting ? t('approve') : t('reject')}
          </Button>
        </div>
      </form>
    </li>
  );
}

export function AddressRequests({ requests }: { requests: AdminAddressRequest[] }) {
  const t = useTranslations('admin.withdrawals.addresses');
  return (
    <Section id="addresses-title" title={t('title')} hint={t('hint')}>
      {requests.length === 0 ? (
        <p className="text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {requests.map((request) => (
            <AddressRequest key={request.id} request={request} />
          ))}
        </ul>
      )}
    </Section>
  );
}

/** The platform's switch for all withdrawals: a setting, changed with a reason and a code. */
export function PauseAll({ paused, version }: { paused: boolean; version: number | null }) {
  const t = useTranslations('admin.withdrawals.controls.pause');
  const action = useWithdrawalAction();
  const form = useCodeAndReason(true);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!form.check()) return;
    const ok = await action.run(
      form.code,
      (requestId) =>
        supabaseBrowser().rpc('set_settings', {
          p_changes: [{ key: 'withdrawals.paused', value: !paused, expected_version: version }],
          p_reason: form.reason.trim(),
          p_request_id: requestId,
        }),
      () => t(paused ? 'resumed' : 'paused'),
    );
    if (ok) form.clear();
  }

  return (
    <Section id="pause-title" title={t('title')} hint={t('hint')}>
      <p className="font-semibold" data-testid="withdrawals-paused" data-paused={paused}>
        {paused ? t('on') : t('off')}
      </p>
      <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
        <WithdrawalNotice outcome={action.outcome} />
        <ReasonInput value={form.reason} onChange={form.setReason} error={form.problems.reason} />
        <AppCodeField value={form.code} onChange={form.setCode} error={form.problems.code} />
        <div>
          <Button type="submit" variant={paused ? 'primary' : 'destructive'} busy={action.busy}>
            {paused ? t('resume') : t('pause')}
          </Button>
        </div>
      </form>
    </Section>
  );
}

/** The smallest deposit credited without a review: a setting, changed with a reason and a code. */
export function MinimumDeposit({ amount: current, version }: { amount: string; version: number }) {
  const t = useTranslations('admin.withdrawals.controls.minimum');
  const action = useWithdrawalAction();
  const form = useCodeAndReason(true);
  const [amount, setAmount] = useState(current);
  const [amountError, setAmountError] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const value = amount.trim();
    const bad = value !== '0' && !isPositiveDecimal(value, 6);
    setAmountError(bad);
    if (!form.check() || bad) return;
    const ok = await action.run(
      form.code,
      (requestId) =>
        supabaseBrowser().rpc('set_settings', {
          p_changes: [{ key: 'deposits.min_amount', value, expected_version: version }],
          p_reason: form.reason.trim(),
          p_request_id: requestId,
        }),
      () => t('saved'),
    );
    if (ok) form.clear();
  }

  return (
    <Section id="minimum-title" title={t('title')} hint={t('hint')}>
      <p className="font-semibold" data-testid="minimum-deposit">
        {Number(current) === 0 ? t('none') : t('current', { amount: current })}
      </p>
      <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
        <WithdrawalNotice outcome={action.outcome} />
        <TextField
          label={t('amount')}
          inputMode="decimal"
          dir="ltr"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          {...(amountError && { error: t('amountError') })}
        />
        <ReasonInput value={form.reason} onChange={form.setReason} error={form.problems.reason} />
        <AppCodeField value={form.code} onChange={form.setCode} error={form.problems.code} />
        <div>
          <Button type="submit" busy={action.busy}>
            {t('submit')}
          </Button>
        </div>
      </form>
    </Section>
  );
}

/** An address and a text (a name or a reason) to add, or one entry to remove; each with a code. */
function AddressList({
  kind,
  entries,
}: {
  kind: 'senders' | 'blocked';
  entries: { address: string; text: string; created_at: string }[];
}) {
  const t = useTranslations(`admin.withdrawals.controls.${kind}`);
  const errorsT = useTranslations('admin.withdrawals.errors');
  const locale = useLocale() as Locale;
  const action = useWithdrawalAction();
  const form = useCodeAndReason(false);
  const [address, setAddress] = useState('');
  const [text, setText] = useState('');
  const [removing, setRemoving] = useState<string | null>(null);
  const [problems, setProblems] = useState({ address: false, text: false });
  const ready = useReady();

  async function add(event: FormEvent) {
    event.preventDefault();
    setRemoving(null);
    const found = {
      address: checkAddress(address) === 'format',
      text: text.trim().length < (kind === 'senders' ? 2 : 3),
    };
    setProblems(found);
    if (!form.check() || found.address || found.text) return;
    const value = address.trim().toLowerCase();
    const ok = await action.run(
      form.code,
      () =>
        kind === 'senders'
          ? supabaseBrowser().rpc('add_withdrawal_sender', {
              p_address: value,
              p_label: text.trim(),
            })
          : supabaseBrowser().rpc('block_withdrawal_address', {
              p_address: value,
              p_reason: text.trim(),
            }),
      () => t('added'),
    );
    if (ok) {
      form.clear();
      setAddress('');
      setText('');
    }
  }

  async function remove(value: string) {
    setRemoving(value);
    if (!form.check()) return;
    const ok = await action.run(
      form.code,
      () =>
        kind === 'senders'
          ? supabaseBrowser().rpc('remove_withdrawal_sender', { p_address: value })
          : supabaseBrowser().rpc('unblock_withdrawal_address', { p_address: value }),
      () => t('removed'),
    );
    if (ok) form.clear();
  }

  return (
    <Section id={`${kind}-title`} title={t('title')} hint={t('hint')}>
      <WithdrawalNotice outcome={action.outcome} />
      {entries.length === 0 ? (
        <p className="text-muted-foreground" data-testid={`${kind}-empty`}>
          {t('empty')}
        </p>
      ) : (
        <ul className="flex flex-col divide-y" data-testid={`${kind}-list`}>
          {entries.map((entry) => (
            <li key={entry.address} className="flex flex-wrap items-center gap-3 py-2">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-semibold">{entry.text}</span>
                <bdi dir="ltr" className="font-mono text-sm break-all">
                  {entry.address}
                </bdi>
                <span className="text-sm text-muted-foreground">
                  <LocalTime iso={entry.created_at} locale={locale} />
                </span>
              </span>
              <Button
                variant="secondary"
                busy={action.busy && removing === entry.address}
                disabled={!ready}
                onClick={() => void remove(entry.address)}
              >
                {kind === 'senders'
                  ? t('remove', { label: entry.text })
                  : t('remove', { address: `${entry.address.slice(0, 8)}…` })}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form className="flex flex-col gap-3" noValidate onSubmit={add}>
        <fieldset className="flex min-w-0 flex-col gap-3" disabled={!ready}>
          <CodeField
            label={t('address')}
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            {...(problems.address && { error: errorsT('address') })}
          />
          <TextField
            label={kind === 'senders' ? t('label') : t('reason')}
            value={text}
            onChange={(event) => setText(event.target.value)}
            {...(problems.text && { error: errorsT(kind === 'senders' ? 'label' : 'reason') })}
          />
          <AppCodeField value={form.code} onChange={form.setCode} error={form.problems.code} />
          <div>
            <Button type="submit" busy={action.busy && removing === null}>
              {t('add')}
            </Button>
          </div>
        </fieldset>
      </form>
    </Section>
  );
}

export function Senders({ senders }: { senders: WithdrawalControls['senders'] }) {
  return (
    <AddressList
      kind="senders"
      entries={senders.map((sender) => ({ ...sender, text: sender.label }))}
    />
  );
}

export function Blocked({ blocked }: { blocked: WithdrawalControls['blocked'] }) {
  return (
    <AddressList
      kind="blocked"
      entries={blocked.map((entry) => ({ ...entry, text: entry.reason }))}
    />
  );
}

/** One user's own controls, found by email. */
export function UserControls({ users }: { users: WithdrawalControls['users'] }) {
  const t = useTranslations('admin.withdrawals.controls.users');
  const errorsT = useTranslations('admin.withdrawals.errors');
  const adminT = useTranslations('admin');
  const action = useWithdrawalAction();
  const form = useCodeAndReason(true);
  const [email, setEmail] = useState('');
  const [paused, setPaused] = useState(false);
  const [locked, setLocked] = useState(false);
  const [amount, setAmount] = useState('');
  const [count, setCount] = useState('');
  const [problems, setProblems] = useState({ email: false, amount: false, count: false });

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = {
      email: !email.includes('@'),
      amount: amount.trim() !== '' && !isPositiveDecimal(amount.trim(), 6),
      count: count.trim() !== '' && !/^[1-9][0-9]{0,5}$/.test(count.trim()),
    };
    setProblems(found);
    if (!form.check() || Object.values(found).some(Boolean)) return;
    const ok = await action.run(
      form.code,
      () =>
        supabaseBrowser().rpc('set_withdrawal_user_controls', {
          p_email: email.trim(),
          p_paused: paused,
          p_address_locked: locked,
          p_daily_amount_limit: amount.trim(),
          // An empty field means the platform's limit: the database reads null that way.
          p_daily_count_limit: (count.trim() === '' ? null : Number(count.trim())) as number,
          p_reason: form.reason.trim(),
        }),
      () => t('saved'),
    );
    if (ok) form.clear();
  }

  const yesNo = (value: boolean) => (value ? t('yes') : t('no'));

  return (
    <Section id="user-controls-title" title={t('title')} hint={t('hint')}>
      {users.length === 0 ? (
        <p className="text-muted-foreground">{t('empty')}</p>
      ) : (
        <DataTable
          caption={t('title')}
          columns={[
            { key: 'email', label: t('columns.email') },
            { key: 'paused', label: t('columns.paused') },
            { key: 'locked', label: t('columns.locked') },
            { key: 'amount', label: t('columns.dailyAmount'), numeric: true },
            { key: 'count', label: t('columns.dailyCount'), numeric: true },
            { key: 'reason', label: t('columns.reason') },
          ]}
          rows={users.map((user) => ({
            id: user.email,
            cells: {
              email: <bdi dir="ltr">{user.email}</bdi>,
              paused: yesNo(user.paused),
              locked: yesNo(user.address_locked),
              amount: user.daily_amount_limit ?? t('platform'),
              count: user.daily_count_limit ?? t('platform'),
              reason: user.reason,
            },
          }))}
        />
      )}
      <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
        <WithdrawalNotice outcome={action.outcome} />
        <CodeField
          label={t('email')}
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          {...(problems.email && { error: errorsT('required') })}
        />
        <Checkbox
          label={t('paused')}
          checked={paused}
          onChange={(event) => setPaused(event.target.checked)}
        />
        <Checkbox
          label={t('locked')}
          checked={locked}
          onChange={(event) => setLocked(event.target.checked)}
        />
        <CodeField
          label={t('dailyAmount')}
          inputMode="decimal"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          {...(problems.amount && { error: adminT('errors.amount', { decimals: 6 }) })}
        />
        <CodeField
          label={t('dailyCount')}
          inputMode="numeric"
          value={count}
          onChange={(event) => setCount(event.target.value.replace(/\D/g, ''))}
          {...(problems.count && { error: errorsT('count') })}
        />
        <ReasonInput value={form.reason} onChange={form.setReason} error={form.problems.reason} />
        <AppCodeField value={form.code} onChange={form.setCode} error={form.problems.code} />
        <div>
          <Button type="submit" busy={action.busy}>
            {t('submit')}
          </Button>
        </div>
      </form>
    </Section>
  );
}
