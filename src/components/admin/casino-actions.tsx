'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { CodeField, SelectField, TextAreaField, TextField } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import {
  casinoSettingName,
  previewWheel,
  type CasinoSettingGroup,
} from '@/lib/admin/casino-settings';
import { decimalText, settingText, settingValue } from '@/lib/admin/house-settings';
import { isPositiveDecimal } from '@/lib/admin/trades';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { useSigned } from './house-actions';
import { OutcomeNotice } from './trade-actions';

// Every casino action needs casino.manage and a fresh code: the database checks both again, and
// every value. These forms only spare a trip.

/** The casino kill switch: the button turns it the other way. */
export function CasinoKillForm({ on }: { on: boolean }) {
  const t = useTranslations('admin.casino.state');
  const signed = useSigned();

  async function submit(event: FormEvent) {
    event.preventDefault();
    await signed.submit(
      {},
      (requestId, reason) =>
        supabaseBrowser().rpc('admin_set_casino_kill', {
          p_on: !on,
          p_reason: reason,
          p_request_id: requestId,
        }),
      () => t('done'),
    );
  }

  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
      <OutcomeNotice outcome={signed.action.outcome} />
      {signed.footer(on ? t('turnOff') : t('turnOn'), !on)}
    </form>
  );
}

/** One game's switch: the button turns it the other way. */
export function CasinoGameForm({ game, enabled }: { game: string; enabled: boolean }) {
  const t = useTranslations('admin.casino.games');
  const signed = useSigned();

  async function submit(event: FormEvent) {
    event.preventDefault();
    await signed.submit(
      {},
      (requestId, reason) =>
        supabaseBrowser().rpc('admin_set_casino_game', {
          p_game: game,
          p_on: !enabled,
          p_reason: reason,
          p_request_id: requestId,
        }),
      () => t('done'),
    );
  }

  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
      <OutcomeNotice outcome={signed.action.outcome} />
      {signed.footer(enabled ? t('turnOff') : t('turnOn'), enabled)}
    </form>
  );
}

/** One wheel table's switch. A table that no longer matches the edge cannot come back on. */
export function CasinoWheelSwitchForm({ table, active }: { table: number; active: boolean }) {
  const t = useTranslations('admin.casino.wheel');
  const signed = useSigned();

  async function submit(event: FormEvent) {
    event.preventDefault();
    await signed.submit(
      {},
      (requestId, reason) =>
        supabaseBrowser().rpc('admin_set_casino_wheel_table', {
          p_table: table,
          p_on: !active,
          p_reason: reason,
          p_request_id: requestId,
        }),
      () => t('switched'),
    );
  }

  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
      <OutcomeNotice outcome={signed.action.outcome} />
      {signed.footer(active ? t('turnOff') : t('turnOn'), active)}
    </form>
  );
}

/** Adds a wheel table from comma separated multipliers, with a live preview of what it returns. */
export function CasinoWheelAddForm() {
  const t = useTranslations('admin.casino.wheel');
  const signed = useSigned();
  const [text, setText] = useState('');
  const preview = previewWheel(text);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const segments = preview?.segments ?? [];
    const ok = await signed.submit(
      { segments: preview === null },
      (requestId, reason) =>
        supabaseBrowser().rpc('admin_add_casino_wheel_table', {
          p_segments: segments,
          p_reason: reason,
          p_request_id: requestId,
        }),
      () => t('added'),
    );
    if (ok) setText('');
  }

  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
      <OutcomeNotice outcome={signed.action.outcome} />
      <CodeField
        label={t('segmentsField')}
        hint={t('segmentsHint')}
        value={text}
        onChange={(event) => setText(event.target.value)}
        {...(signed.problems.segments && { error: t('segmentsError') })}
      />
      <p className="text-sm text-muted-foreground" data-testid="wheel-add-preview">
        {preview
          ? t('preview', {
              count: preview.segments.length,
              returnPercent: decimalText(preview.returnPercent),
              winChance: decimalText(preview.winChance),
            })
          : t('previewNone')}
      </p>
      {signed.footer(t('add'))}
    </form>
  );
}

/** The casino values, grouped: each field sends only when changed. */
export function CasinoSettingsForm({ groups }: { groups: CasinoSettingGroup[] }) {
  const t = useTranslations('admin.casino.settings');
  const signed = useSigned();
  // A setting added later has no text yet: its key shows until the messages catch up.
  const item = (path: string) => {
    const key = `items.${path}` as 'title';
    return t.has(key) ? t(key) : null;
  };
  const settings = groups.flatMap((group) => group.settings);
  const initial = Object.fromEntries(settings.map((s) => [s.key, settingText(s)]));
  const [values, setValues] = useState<Record<string, string>>(initial);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const changed = settings.filter((s) => (values[s.key] ?? '').trim() !== initial[s.key]);
    if (changed.length === 0) {
      signed.action.setOutcome({ kind: 'done', text: t('nothing') });
      return;
    }
    const own = Object.fromEntries(
      changed.map((s) => [s.key, settingValue(s, values[s.key] ?? '') === null]),
    );
    await signed.submit(
      own,
      (requestId, reason) =>
        supabaseBrowser().rpc('set_settings', {
          p_changes: changed.map((s) => ({
            key: s.key,
            value: settingValue(s, values[s.key] ?? ''),
            expected_version: s.version,
          })),
          p_reason: reason,
          p_request_id: requestId,
        }),
      () => t('saved'),
    );
  }

  return (
    <form className="flex flex-col gap-6" noValidate onSubmit={submit}>
      <OutcomeNotice outcome={signed.action.outcome} />
      {groups.map((group) => (
        <fieldset key={group.id} className="flex min-w-0 flex-col gap-3">
          <legend className="font-semibold">{t(`groups.${group.id}.title`)}</legend>
          <p className="text-sm text-muted-foreground">{t(`groups.${group.id}.intro`)}</p>
          {group.settings.map((setting) => {
            const name = casinoSettingName(setting.key);
            return (
              <TextField
                key={setting.key}
                label={item(`${name}.label`) ?? setting.key}
                dir="ltr"
                hint={[
                  item(`${name}.help`),
                  t(`types.${setting.valueType}`, {
                    min: setting.min ?? '—',
                    max: setting.max ?? '—',
                    unlimited: setting.allowsUnlimited ? 'yes' : 'no',
                  }),
                ]
                  .filter(Boolean)
                  .join(' ')}
                value={values[setting.key] ?? ''}
                onChange={(event) => setValues({ ...values, [setting.key]: event.target.value })}
                {...(signed.problems[setting.key] && { error: t('invalid') })}
              />
            );
          })}
        </fieldset>
      ))}
      {signed.footer(t('submit'))}
    </form>
  );
}

/** The real-money master switch (owner only): the button turns it the other way. */
export function CasinoRealSwitchForm({ on }: { on: boolean }) {
  const t = useTranslations('admin.casino.real.status');
  const signed = useSigned();

  async function submit(event: FormEvent) {
    event.preventDefault();
    await signed.submit(
      {},
      (requestId, reason) =>
        supabaseBrowser().rpc('admin_set_casino_real', {
          p_on: !on,
          p_reason: reason,
          p_request_id: requestId,
        }),
      () => t('done'),
    );
  }

  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
      <OutcomeNotice outcome={signed.action.outcome} />
      {signed.footer(on ? t('turnOff') : t('turnOn'), on)}
    </form>
  );
}

/** Resumes real bets after the reserve pause (owner only). */
export function CasinoRealResumeForm() {
  const t = useTranslations('admin.casino.real.status');
  const signed = useSigned();

  async function submit(event: FormEvent) {
    event.preventDefault();
    await signed.submit(
      {},
      (requestId, reason) =>
        supabaseBrowser().rpc('admin_resume_casino_real', {
          p_reason: reason,
          p_request_id: requestId,
        }),
      () => t('resumed'),
    );
  }

  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
      <OutcomeNotice outcome={signed.action.outcome} />
      {signed.footer(t('resume'))}
    </form>
  );
}

/** Funds the casino reserve from the owner's capital, or takes some of it back. */
export function CasinoReserveForm() {
  const t = useTranslations('admin.casino.real.reserve');
  const signed = useSigned();
  const [direction, setDirection] = useState<'fund' | 'withdraw'>('fund');
  const [amount, setAmount] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    const value = amount.trim();
    const ok = await signed.submit(
      { amount: !isPositiveDecimal(value, 6) },
      (requestId, reason) =>
        supabaseBrowser().rpc(
          direction === 'fund' ? 'admin_fund_casino_reserve' : 'admin_withdraw_casino_reserve',
          { p_amount: value, p_reason: reason, p_request_id: requestId },
        ),
      () => (direction === 'fund' ? t('funded') : t('withdrawn')),
    );
    if (ok) setAmount('');
  }

  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
      <OutcomeNotice outcome={signed.action.outcome} />
      <SelectField
        label={t('direction')}
        value={direction}
        onChange={(event) => setDirection(event.target.value as 'fund' | 'withdraw')}
      >
        <option value="fund">{t('fund')}</option>
        <option value="withdraw">{t('withdraw')}</option>
      </SelectField>
      <CodeField
        label={t('amount')}
        inputMode="decimal"
        value={amount}
        onChange={(event) => setAmount(event.target.value)}
        {...(signed.problems.amount && { error: t('amountError') })}
      />
      {signed.footer(t('submit'))}
    </form>
  );
}

/** Publishes a new version of the casino risk text; players accept it again before betting. */
export function CasinoDisclosureForm() {
  const t = useTranslations('admin.casino.real.disclosure');
  const signed = useSigned();
  const [ar, setAr] = useState('');
  const [en, setEn] = useState('');
  // The database accepts 20 to 20000 characters for each text.
  const bad = (v: string) => v.trim().length < 20 || v.trim().length > 20000;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const ok = await signed.submit(
      { ar: bad(ar), en: bad(en) },
      (requestId, reason) =>
        supabaseBrowser().rpc('admin_publish_casino_disclosure', {
          p_body_ar: ar.trim(),
          p_body_en: en.trim(),
          p_reason: reason,
          p_request_id: requestId,
        }),
      () => t('published'),
    );
    if (ok) {
      setAr('');
      setEn('');
    }
  }

  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
      <OutcomeNotice outcome={signed.action.outcome} />
      <TextAreaField
        label={t('ar')}
        dir="rtl"
        rows={8}
        value={ar}
        onChange={(event) => setAr(event.target.value)}
        {...(signed.problems.ar && { error: t('length') })}
      />
      <TextAreaField
        label={t('en')}
        dir="ltr"
        rows={8}
        value={en}
        onChange={(event) => setEn(event.target.value)}
        {...(signed.problems.en && { error: t('length') })}
      />
      {signed.footer(t('submit'))}
    </form>
  );
}

/** Goes to one round's page by its number. Reads only: no code needed. */
export function CasinoOpenRoundForm() {
  const t = useTranslations('admin.casino.real.open');
  const router = useRouter();
  const [id, setId] = useState('');
  const [bad, setBad] = useState(false);

  function submit(event: FormEvent) {
    event.preventDefault();
    const value = id.trim();
    const ok = /^[1-9][0-9]{0,15}$/.test(value);
    setBad(!ok);
    if (ok) router.push(`/admin/casino/rounds/${value}`);
  }

  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
      <TextField
        label={t('field')}
        dir="ltr"
        inputMode="numeric"
        value={id}
        onChange={(event) => setId(event.target.value)}
        {...(bad && { error: t('error') })}
      />
      <Button type="submit">{t('submit')}</Button>
    </form>
  );
}

/**
 * Corrects one round whose true payout differs from what was paid (rules §10). The difference is
 * booked whichever side it favours; the database checks the window, the cap and the evidence.
 */
export function CasinoCorrectionForm({ round }: { round: number }) {
  const t = useTranslations('admin.casino.round.correction');
  const signed = useSigned();
  const [payout, setPayout] = useState('');
  const [evidence, setEvidence] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    const value = payout.trim();
    const ok = await signed.submit(
      {
        // Zero is a valid true payout: a losing round that should have lost.
        payout: !(value === '0' || isPositiveDecimal(value, 6)),
        evidence: evidence.trim().length < 10 || evidence.trim().length > 4000,
      },
      (requestId, reason) =>
        supabaseBrowser().rpc('admin_correct_casino_round', {
          p_round: round,
          p_true_payout: value,
          p_reason: reason,
          p_evidence: evidence.trim(),
          p_request_id: requestId,
        }),
      () => t('booked'),
    );
    if (ok) {
      setPayout('');
      setEvidence('');
    }
  }

  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
      <OutcomeNotice outcome={signed.action.outcome} />
      <p className="text-sm text-muted-foreground">{t('warning')}</p>
      <CodeField
        label={t('payout')}
        inputMode="decimal"
        value={payout}
        onChange={(event) => setPayout(event.target.value)}
        {...(signed.problems.payout && { error: t('payoutError') })}
      />
      <TextAreaField
        label={t('evidence')}
        hint={t('evidenceHint')}
        rows={4}
        value={evidence}
        onChange={(event) => setEvidence(event.target.value)}
        {...(signed.problems.evidence && { error: t('evidenceError') })}
      />
      {signed.footer(t('submit'))}
    </form>
  );
}

/** Reviews one suspicion flag: it only records the decision, nothing is blocked. */
export function CasinoFlagReviewForm({ flag }: { flag: number }) {
  const t = useTranslations('admin.casino.real.flags');
  const signed = useSigned();
  const [decision, setDecision] = useState<'cleared' | 'confirmed'>('cleared');

  async function submit(event: FormEvent) {
    event.preventDefault();
    await signed.submit(
      {},
      (requestId, reason) =>
        supabaseBrowser().rpc('admin_review_casino_flag', {
          p_flag: flag,
          p_decision: decision,
          p_reason: reason,
          p_request_id: requestId,
        }),
      () => t('done'),
    );
  }

  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
      <OutcomeNotice outcome={signed.action.outcome} />
      <SelectField
        label={t('decision')}
        value={decision}
        onChange={(event) => setDecision(event.target.value as 'cleared' | 'confirmed')}
      >
        <option value="cleared">{t('decisions.cleared')}</option>
        <option value="confirmed">{t('decisions.confirmed')}</option>
      </SelectField>
      {signed.footer(t('submit'))}
    </form>
  );
}
