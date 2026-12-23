'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { Checkbox, CodeField, SelectField, TextAreaField, TextField } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import type { Instrument } from '@/lib/admin/load';
import {
  adminErrorKey,
  isPositiveDecimal,
  localInputToIso,
  type AdminErrorKey,
} from '@/lib/admin/trades';
import { supabaseBrowser } from '@/lib/supabase/browser';

type FieldName =
  'instrument' | 'code' | 'opens' | 'closes' | 'cap' | 'min' | 'max' | 'level' | 'loss';
type Problem = { key: 'required' | 'amount'; decimals?: number };

// How many decimals the database keeps for each number.
const decimals: Partial<Record<FieldName, number>> = { cap: 6, min: 6, max: 6, level: 10, loss: 2 };

// The levels a private trade may start from; Bronze would be everyone.
const PRIVATE_LEVELS = ['silver', 'gold', 'platinum', 'diamond'] as const;

/** Creates a trade. The database checks every rule again; this form only explains them. */
export function TradeForm({ instruments }: { instruments: Instrument[] }) {
  const t = useTranslations('admin');
  const router = useRouter();
  // One id per form: a second press, or a retry after a lost answer, creates nothing new.
  const [requestId] = useState(() => crypto.randomUUID());
  const [values, setValues] = useState<Record<FieldName, string>>({
    instrument: instruments.find((item) => item.is_enabled)?.key ?? '',
    code: '',
    opens: '',
    closes: '',
    cap: '',
    min: '',
    max: '',
    level: '',
    loss: '',
  });
  const [allowAuto, setAllowAuto] = useState(true);
  const [quotaExempt, setQuotaExempt] = useState(false);
  // Empty: a public trade. Otherwise the lowest level that may join it.
  const [minLevel, setMinLevel] = useState('');
  const [noteAr, setNoteAr] = useState('');
  const [noteEn, setNoteEn] = useState('');
  const [problems, setProblems] = useState<Partial<Record<FieldName, Problem>>>({});
  const [error, setError] = useState<{ key: AdminErrorKey; detail?: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const set = (name: FieldName) => (event: { target: { value: string } }) =>
    setValues((current) => ({ ...current, [name]: event.target.value }));

  function check(): Partial<Record<FieldName, Problem>> {
    const found: Partial<Record<FieldName, Problem>> = {};
    if (!values.instrument) found.instrument = { key: 'required' };
    if (!localInputToIso(values.closes)) found.closes = { key: 'required' };
    for (const [name, places] of Object.entries(decimals) as [FieldName, number][]) {
      if (!isPositiveDecimal(values[name].trim(), places)) {
        found[name] = { key: 'amount', decimals: places };
      }
    }
    return found;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = check();
    setProblems(found);
    if (Object.keys(found).length > 0) return;

    setBusy(true);
    setError(null);
    const { data, error: failed } = await supabaseBrowser().rpc('create_trade', {
      p_instrument: values.instrument,
      p_code: values.code.trim(),
      // Empty means "now": the database reads null that way. The generated types cannot
      // say a parameter takes null.
      p_entry_opens_at: localInputToIso(values.opens) as string,
      p_entry_closes_at: localInputToIso(values.closes)!,
      p_cap: values.cap.trim(),
      p_min_per_user: values.min.trim(),
      p_max_per_user: values.max.trim(),
      p_stop_loss_level: values.level.trim(),
      p_max_loss_percent: values.loss.trim(),
      p_allow_auto: allowAuto,
      p_quota_exempt: quotaExempt,
      p_note_ar: noteAr,
      p_note_en: noteEn,
      p_request_id: requestId,
      ...(minLevel && { p_min_level: minLevel }),
    });
    if (failed || data === null) {
      setBusy(false);
      setError({ key: adminErrorKey(failed), ...(failed?.message && { detail: failed.message }) });
      return;
    }
    router.push(`/admin/trades/${data}`);
  }

  const problem = (name: FieldName) => {
    const found = problems[name];
    if (!found) return {};
    return {
      error:
        found.key === 'amount'
          ? t('errors.amount', { decimals: found.decimals ?? 6 })
          : t('errors.required'),
    };
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
      {error && (
        <Notice kind="error" title={t(`errors.${error.key}`)}>
          {error.key === 'invalid' && error.detail && <bdi dir="ltr">{error.detail}</bdi>}
        </Notice>
      )}

      <SelectField
        label={t('trades.form.instrument')}
        value={values.instrument}
        onChange={set('instrument')}
        {...problem('instrument')}
      >
        {instruments
          .filter((item) => item.is_enabled)
          .map((item) => (
            <option key={item.key} value={item.key}>
              {item.key}
            </option>
          ))}
      </SelectField>
      <CodeField
        label={t('trades.form.code')}
        hint={t('trades.form.codeHint')}
        maxLength={16}
        value={values.code}
        onChange={(event) =>
          setValues((current) => ({
            ...current,
            code: event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''),
          }))
        }
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          type="datetime-local"
          label={t('trades.form.opens')}
          hint={t('trades.form.opensHint')}
          value={values.opens}
          onChange={set('opens')}
        />
        <TextField
          type="datetime-local"
          label={t('trades.form.closes')}
          hint={t('trades.form.closesHint')}
          value={values.closes}
          onChange={set('closes')}
          {...problem('closes')}
        />
      </div>
      <CodeField
        label={t('trades.form.cap')}
        hint={t('trades.form.capHint')}
        inputMode="decimal"
        value={values.cap}
        onChange={set('cap')}
        {...problem('cap')}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <CodeField
          label={t('trades.form.min')}
          inputMode="decimal"
          value={values.min}
          onChange={set('min')}
          {...problem('min')}
        />
        <CodeField
          label={t('trades.form.max')}
          inputMode="decimal"
          value={values.max}
          onChange={set('max')}
          {...problem('max')}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <CodeField
          label={t('trades.form.level')}
          inputMode="decimal"
          value={values.level}
          onChange={set('level')}
          {...problem('level')}
        />
        <CodeField
          label={t('trades.form.loss')}
          hint={t('trades.form.lossHint')}
          inputMode="decimal"
          value={values.loss}
          onChange={set('loss')}
          {...problem('loss')}
        />
      </div>
      <SelectField
        label={t('trades.form.minLevel')}
        hint={t('trades.form.minLevelHint')}
        value={minLevel}
        onChange={(event) => setMinLevel(event.target.value)}
      >
        <option value="">{t('trades.form.minLevelPublic')}</option>
        {PRIVATE_LEVELS.map((level) => (
          <option key={level} value={level}>
            {t('trades.form.minLevelFrom', { level: t(`academy.form.levels.${level}`) })}
          </option>
        ))}
      </SelectField>
      <div className="flex flex-col">
        <Checkbox
          label={t('trades.form.auto')}
          checked={allowAuto}
          onChange={(event) => setAllowAuto(event.target.checked)}
        />
        <Checkbox
          label={t('trades.form.exempt')}
          checked={quotaExempt}
          onChange={(event) => setQuotaExempt(event.target.checked)}
        />
      </div>
      <TextAreaField
        label={t('trades.form.noteAr')}
        dir="rtl"
        maxLength={500}
        value={noteAr}
        onChange={(event) => setNoteAr(event.target.value)}
      />
      <TextAreaField
        label={t('trades.form.noteEn')}
        dir="ltr"
        maxLength={500}
        value={noteEn}
        onChange={(event) => setNoteEn(event.target.value)}
      />
      <div>
        <Button type="submit" busy={busy}>
          {t('trades.form.submit')}
        </Button>
      </div>
    </form>
  );
}
