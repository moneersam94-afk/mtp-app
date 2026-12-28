'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent, type ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Checkbox, CodeField, SelectField, TextAreaField, TextField } from '@/components/ui/field';
import type { HouseSetup } from '@/lib/admin/house';
import { settingText, settingValue, type HouseSetting } from '@/lib/admin/house-settings';
import { isPositiveDecimal, isReason, localInputToIso } from '@/lib/admin/trades';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { AppCodeField, OutcomeNotice, ReasonField, SIX_DIGITS, useAction } from './trade-actions';

// Every personal trading action needs house.manage and a fresh code: the database checks both
// again, and every value. These forms only spare a trip.

type CallError = { code?: string; message?: string; hint?: string } | null;

/** A reason and a fresh code: what every action here ends with (also the platform screens). */
export function useSigned() {
  const action = useAction();
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [problems, setProblems] = useState<Record<string, boolean>>({});

  /** Checks the fields (the form's own plus reason and code), then the code, then calls. */
  async function submit(
    own: Record<string, boolean>,
    call: (requestId: string, reason: string) => PromiseLike<{ error: CallError }>,
    done: () => string,
  ) {
    const found = { ...own, reason: !isReason(reason), code: !SIX_DIGITS.test(code) };
    setProblems(found);
    if (Object.values(found).some(Boolean) || !(await action.verifyCode(code))) return false;
    const ok = await action.run((requestId) => call(requestId, reason.trim()), done);
    setCode('');
    if (ok) setReason('');
    return ok;
  }

  const footer = (label: string, destructive = false): ReactNode => (
    <>
      <ReasonField value={reason} onChange={setReason} error={Boolean(problems.reason)} />
      <AppCodeField value={code} onChange={setCode} error={Boolean(problems.code)} />
      <Button type="submit" busy={action.busy} variant={destructive ? 'destructive' : 'primary'}>
        {label}
      </Button>
    </>
  );

  return { action, problems, submit, footer };
}

type SwitchChoice = 'master' | 'kill' | 'reduce_only';

/** The three switches: real money for personal trading, its kill switch, and reduce-only. */
export function HouseSwitchesForm({ symbols }: { symbols: string[] }) {
  const t = useTranslations('admin.house.switches');
  const signed = useSigned();
  const [which, setWhich] = useState<SwitchChoice>('kill');
  const [on, setOn] = useState(true);
  const [symbol, setSymbol] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    await signed.submit(
      {},
      (requestId, reason) => {
        const supabase = supabaseBrowser();
        if (which === 'master')
          return supabase.rpc('admin_set_house_master', {
            p_on: on,
            p_reason: reason,
            p_request_id: requestId,
          });
        if (which === 'kill')
          return supabase.rpc('admin_set_house_kill', {
            p_on: on,
            p_reason: reason,
            p_request_id: requestId,
          });
        return supabase.rpc('admin_set_house_reduce_only', {
          p_on: on,
          // Empty means every instrument.
          p_symbol: (symbol || null) as string,
          p_reason: reason,
          p_request_id: requestId,
        });
      },
      () => t('done'),
    );
  }

  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
      <OutcomeNotice outcome={signed.action.outcome} />
      <SelectField
        label={t('which')}
        value={which}
        onChange={(event) => setWhich(event.target.value as SwitchChoice)}
      >
        <option value="kill">{t('kill')}</option>
        <option value="reduce_only">{t('reduceOnly')}</option>
        <option value="master">{t('master')}</option>
      </SelectField>
      {which === 'reduce_only' && (
        <SelectField
          label={t('instrument')}
          value={symbol}
          onChange={(event) => setSymbol(event.target.value)}
        >
          <option value="">{t('allInstruments')}</option>
          {symbols.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </SelectField>
      )}
      <SelectField
        label={t('state')}
        value={on ? 'on' : 'off'}
        onChange={(event) => setOn(event.target.value === 'on')}
      >
        <option value="on">{t('on')}</option>
        <option value="off">{t('off')}</option>
      </SelectField>
      {which === 'master' && on && (
        <p className="text-sm text-muted-foreground">{t('masterHint')}</p>
      )}
      {signed.footer(t('submit'), which === 'kill' && on)}
    </form>
  );
}

/** Funds the reserve from the owner's capital, or takes a surplus back (solvency checked). */
export function HouseReserveForm() {
  const t = useTranslations('admin.house.reserve');
  const signed = useSigned();
  const [direction, setDirection] = useState<'fund' | 'take'>('fund');
  const [amount, setAmount] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    const value = amount.trim();
    const ok = await signed.submit(
      { amount: !isPositiveDecimal(value, 6) },
      (requestId, reason) =>
        supabaseBrowser().rpc(
          direction === 'fund' ? 'admin_fund_house_reserve' : 'admin_take_house_surplus',
          { p_amount: value, p_reason: reason, p_request_id: requestId },
        ),
      () => (direction === 'fund' ? t('funded') : t('taken')),
    );
    if (ok) setAmount('');
  }

  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
      <OutcomeNotice outcome={signed.action.outcome} />
      <SelectField
        label={t('direction')}
        value={direction}
        onChange={(event) => setDirection(event.target.value as 'fund' | 'take')}
      >
        <option value="fund">{t('fund')}</option>
        <option value="take">{t('take')}</option>
      </SelectField>
      <p className="text-sm text-muted-foreground">
        {direction === 'fund' ? t('fundHint') : t('takeHint')}
      </p>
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

/** The personal trading values (V1 to V21): each field sends only when changed. */
export function HouseSettingsForm({ settings }: { settings: HouseSetting[] }) {
  const t = useTranslations('admin.house.settings');
  const signed = useSigned();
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
    <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
      <OutcomeNotice outcome={signed.action.outcome} />
      {settings.map((setting) => (
        <TextField
          key={setting.key}
          label={setting.key}
          dir="ltr"
          hint={t(`types.${setting.valueType}`, {
            min: setting.min ?? '—',
            max: setting.max ?? '—',
            unlimited: setting.allowsUnlimited ? 'yes' : 'no',
          })}
          value={values[setting.key] ?? ''}
          onChange={(event) => setValues({ ...values, [setting.key]: event.target.value })}
          {...(signed.problems[setting.key] && { error: t('invalid') })}
        />
      ))}
      {signed.footer(t('submit'))}
    </form>
  );
}

type Instrument = HouseSetup['instruments'][number];

/** One instrument's values; empty fields stay as they are. */
export function HouseInstrumentForm({ instrument }: { instrument: Instrument }) {
  const t = useTranslations('admin.house.instruments');
  const signed = useSigned();
  const [enabled, setEnabled] = useState(instrument.enabled);
  const [fields, setFields] = useState({
    leverage: instrument.max_leverage === null ? '' : String(instrument.max_leverage),
    spread: instrument.spread_percent ?? '',
    min: instrument.min_margin ?? '',
    max: instrument.max_margin ?? '',
    cap: instrument.exposure_cap ?? '',
  });
  const set = (name: keyof typeof fields) => (event: { target: { value: string } }) =>
    setFields({ ...fields, [name]: event.target.value });
  const blankOr = (value: string, valid: (v: string) => boolean) =>
    value.trim() !== '' && !valid(value.trim());

  async function submit(event: FormEvent) {
    event.preventDefault();
    await signed.submit(
      {
        leverage: blankOr(fields.leverage, (v) => /^[1-9][0-9]{0,3}$/.test(v)),
        spread: blankOr(fields.spread, (v) => isPositiveDecimal(v, 4) || v === '0'),
        min: blankOr(fields.min, (v) => isPositiveDecimal(v, 6)),
        max: blankOr(fields.max, (v) => isPositiveDecimal(v, 6)),
        cap: blankOr(fields.cap, (v) => isPositiveDecimal(v, 6)),
      },
      (requestId, reason) =>
        supabaseBrowser().rpc('admin_set_house_instrument', {
          p_symbol: instrument.symbol,
          p_enabled: enabled,
          p_max_leverage: (fields.leverage.trim() || null) as string,
          p_spread_percent: (fields.spread.trim() || null) as string,
          p_min_margin: (fields.min.trim() || null) as string,
          p_max_margin: (fields.max.trim() || null) as string,
          p_exposure_cap: (fields.cap.trim() || null) as string,
          p_reason: reason,
          p_request_id: requestId,
        }),
      () => t('saved'),
    );
  }

  const field = (name: keyof typeof fields, label: string) => (
    <CodeField
      label={label}
      inputMode="decimal"
      value={fields[name]}
      onChange={set(name)}
      {...(signed.problems[name] && { error: t('invalid') })}
    />
  );
  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
      <OutcomeNotice outcome={signed.action.outcome} />
      <Checkbox
        label={t('enabled')}
        checked={enabled}
        onChange={(event) => setEnabled(event.target.checked)}
      />
      {field('leverage', t('leverage'))}
      {field('spread', t('spread'))}
      {field('min', t('minMargin'))}
      {field('max', t('maxMargin'))}
      {field('cap', t('exposureCap'))}
      {signed.footer(t('submit'))}
    </form>
  );
}

/** The second price source and the appropriateness test. */
export function HouseConfigForm({
  secondSource,
  quizId,
}: {
  secondSource: HouseSetup['second_source'];
  quizId: number | null;
}) {
  const t = useTranslations('admin.house.config');
  const signed = useSigned();
  const [source, setSource] = useState(secondSource ?? '');
  const [quiz, setQuiz] = useState(quizId === null ? '' : String(quizId));

  async function submit(event: FormEvent) {
    event.preventDefault();
    await signed.submit(
      { quiz: quiz.trim() !== '' && !/^[1-9][0-9]{0,15}$/.test(quiz.trim()) },
      (requestId, reason) =>
        supabaseBrowser().rpc('admin_set_house_config', {
          p_second_source: source,
          p_appropriateness_quiz: (quiz.trim() ? Number(quiz.trim()) : null) as number,
          p_reason: reason,
          p_request_id: requestId,
        }),
      () => t('saved'),
    );
  }

  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
      <OutcomeNotice outcome={signed.action.outcome} />
      <SelectField
        label={t('secondSource')}
        value={source}
        onChange={(event) => setSource(event.target.value)}
      >
        <option value="">{t('notSet')}</option>
        <option value="okx">OKX</option>
        <option value="coinbase">Coinbase</option>
      </SelectField>
      <CodeField
        label={t('quiz')}
        hint={t('quizHint')}
        inputMode="numeric"
        value={quiz}
        onChange={(event) => setQuiz(event.target.value)}
        {...(signed.problems.quiz && { error: t('invalid') })}
      />
      {signed.footer(t('submit'))}
    </form>
  );
}

/** Adds a maintenance window (times in the admin's own clock, stored in UTC). */
export function HouseMaintenanceForm() {
  const t = useTranslations('admin.house.maintenance');
  const signed = useSigned();
  const [starts, setStarts] = useState('');
  const [ends, setEnds] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    const from = localInputToIso(starts);
    const to = localInputToIso(ends);
    const ok = await signed.submit(
      { starts: from === null, ends: to === null || (from !== null && to <= from) },
      (requestId, reason) =>
        supabaseBrowser().rpc('admin_add_house_maintenance', {
          p_starts_at: from as string,
          p_ends_at: to as string,
          p_reason: reason,
          p_request_id: requestId,
        }),
      () => t('added'),
    );
    if (ok) {
      setStarts('');
      setEnds('');
    }
  }

  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
      <OutcomeNotice outcome={signed.action.outcome} />
      <TextField
        type="datetime-local"
        label={t('starts')}
        value={starts}
        onChange={(event) => setStarts(event.target.value)}
        {...(signed.problems.starts && { error: t('invalid') })}
      />
      <TextField
        type="datetime-local"
        label={t('ends')}
        value={ends}
        onChange={(event) => setEnds(event.target.value)}
        {...(signed.problems.ends && { error: t('invalid') })}
      />
      {signed.footer(t('submit'))}
    </form>
  );
}

/** Cancels one maintenance window. */
export function HouseMaintenanceCancel({ id }: { id: number }) {
  const t = useTranslations('admin.house.maintenance');
  const signed = useSigned();
  async function submit(event: FormEvent) {
    event.preventDefault();
    await signed.submit(
      {},
      (requestId, reason) =>
        supabaseBrowser().rpc('admin_cancel_house_maintenance', {
          p_id: id,
          p_reason: reason,
          p_request_id: requestId,
        }),
      () => t('cancelled'),
    );
  }
  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
      <OutcomeNotice outcome={signed.action.outcome} />
      {signed.footer(t('cancel'), true)}
    </form>
  );
}

/** Publishes a new version of the risk text; users accept it again before their next opening. */
export function HouseDisclosureForm() {
  const t = useTranslations('admin.house.disclosure');
  const signed = useSigned();
  const [ar, setAr] = useState('');
  const [en, setEn] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    const ok = await signed.submit(
      { ar: ar.trim().length < 20, en: en.trim().length < 20 },
      (requestId, reason) =>
        supabaseBrowser().rpc('admin_publish_house_disclosure', {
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
        {...(signed.problems.ar && { error: t('tooShort') })}
      />
      <TextAreaField
        label={t('en')}
        dir="ltr"
        rows={8}
        value={en}
        onChange={(event) => setEn(event.target.value)}
        {...(signed.problems.en && { error: t('tooShort') })}
      />
      {signed.footer(t('submit'))}
    </form>
  );
}

/**
 * Corrects one close for a wrong price (rules 9.1): the true market price at opening and/or at
 * closing, with the evidence that both sources were wrong. Symmetric: the difference is booked
 * whichever side it favours.
 */
export function HouseCorrectionForm({ closeId }: { closeId: number }) {
  const t = useTranslations('admin.house.correction');
  const signed = useSigned();
  const [entry, setEntry] = useState('');
  const [exit, setExit] = useState('');
  const [evidence, setEvidence] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    const price = (v: string) => v.trim() !== '' && !isPositiveDecimal(v.trim(), 10);
    const ok = await signed.submit(
      {
        entry: price(entry) || (entry.trim() === '' && exit.trim() === ''),
        exit: price(exit),
        evidence: evidence.trim().length < 10,
      },
      (requestId, reason) =>
        supabaseBrowser().rpc('admin_correct_house_close', {
          p_close: closeId,
          p_market_entry: entry.trim(),
          p_market_exit: exit.trim(),
          p_reason: reason,
          p_evidence: evidence.trim(),
          p_request_id: requestId,
        }),
      () => t('done'),
    );
    if (ok) {
      setEntry('');
      setExit('');
      setEvidence('');
    }
  }

  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
      <OutcomeNotice outcome={signed.action.outcome} />
      <p className="text-sm text-muted-foreground">{t('hint')}</p>
      <CodeField
        label={t('entry')}
        inputMode="decimal"
        value={entry}
        onChange={(event) => setEntry(event.target.value)}
        {...(signed.problems.entry && { error: t('priceError') })}
      />
      <CodeField
        label={t('exit')}
        inputMode="decimal"
        value={exit}
        onChange={(event) => setExit(event.target.value)}
        {...(signed.problems.exit && { error: t('priceError') })}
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
