'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { SelectField, TextField } from '@/components/ui/field';
import type { HeldDeposit, PlatformSwitch, SwitchName } from '@/lib/admin/platform';
import { isPositiveDecimal } from '@/lib/admin/trades';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { useReady } from '@/lib/use-ready';

import { useSigned } from './house-actions';
import { OutcomeNotice } from './trade-actions';

// The platform's switches and the held deposits (admin powers, part 7). The database checks
// the permission, the fresh code and every value again; these forms only spare a trip.

/** Turns one of the platform's switches on or off, through the settings' own history. */
export function PlatformSwitchForm({ switches }: { switches: PlatformSwitch[] }) {
  const t = useTranslations('admin.platform');
  const ready = useReady();
  const signed = useSigned();
  const [name, setName] = useState<SwitchName>('kill');
  const [on, setOn] = useState(true);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const chosen = switches.find((s) => s.name === name);
    if (!chosen) return;
    await signed.submit(
      {},
      (requestId, reason) =>
        supabaseBrowser().rpc('set_settings', {
          p_changes: [{ key: chosen.key, value: on, expected_version: chosen.version }],
          p_reason: reason,
          p_request_id: requestId,
        }),
      () => t('done'),
    );
  }

  return (
    <form
      className="flex flex-col gap-3"
      noValidate
      onSubmit={submit}
      data-testid="platform-switch-form"
    >
      <OutcomeNotice outcome={signed.action.outcome} />
      {/* A choice made before the page runs would show on screen and not reach the form. */}
      <fieldset className="flex min-w-0 flex-col gap-3" disabled={!ready}>
        <SelectField
          label={t('which')}
          value={name}
          onChange={(event) => setName(event.target.value as SwitchName)}
        >
          {switches.map((s) => (
            <option key={s.name} value={s.name}>
              {t(`switches.${s.name}.title`)}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t('state')}
          value={on ? 'on' : 'off'}
          onChange={(event) => setOn(event.target.value === 'on')}
        >
          <option value="on">{t('on')}</option>
          <option value="off">{t('off')}</option>
        </SelectField>
        {signed.footer(t('submit'), on)}
      </fieldset>
    </form>
  );
}

/**
 * Releases a held deposit to its account. A deposit to an unknown address needs the account
 * it belongs to, and one of another coin the USDT value that reached custody.
 */
export function ReleaseDepositForm({ deposit }: { deposit: HeldDeposit }) {
  const t = useTranslations('admin.deposits');
  const signed = useSigned();
  const [amount, setAmount] = useState('');
  const [user, setUser] = useState('');
  const needsAmount = deposit.amount === null;
  const needsUser = deposit.user_id === null;
  const userOk = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    user.trim(),
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    const ok = await signed.submit(
      {
        amount: needsAmount && !isPositiveDecimal(amount.trim(), 6),
        user: needsUser && !userOk,
      },
      (requestId, reason) =>
        supabaseBrowser().rpc('release_held_deposit', {
          p_deposit_id: deposit.id,
          p_reason: reason,
          p_request_id: requestId,
          ...(needsAmount && { p_amount: amount.trim() }),
          ...(needsUser && { p_user_id: user.trim() }),
        }),
      () => t('released'),
    );
    if (ok) {
      setAmount('');
      setUser('');
    }
  }

  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={submit} data-testid="release-form">
      <OutcomeNotice outcome={signed.action.outcome} />
      {needsUser && (
        <TextField
          dir="ltr"
          label={t('user')}
          value={user}
          onChange={(event) => setUser(event.target.value)}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          {...(signed.problems.user && { error: t('userInvalid') })}
        />
      )}
      {needsAmount && (
        <TextField
          dir="ltr"
          inputMode="decimal"
          label={t('amount')}
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          {...(signed.problems.amount && { error: t('amountInvalid') })}
        />
      )}
      {signed.footer(t('release'))}
    </form>
  );
}
