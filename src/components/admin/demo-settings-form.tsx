'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Switch, TextAreaField, TextField } from '@/components/ui/field';
import {
  periodDays,
  type DemoSettingKey,
  type DemoSettings,
  type DemoSettingVersions,
  type SiteText,
} from '@/lib/admin/demo-settings';
import { isReason } from '@/lib/admin/trades';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { AppCodeField, OutcomeNotice, ReasonField, SIX_DIGITS, useAction } from './trade-actions';

// What the database accepts for each value; it checks them all again.
const USDT = /^(0|[1-9][0-9]{0,13})(\.[0-9]{1,6})?$/;
const PERCENT = /^(0|[1-9][0-9]?|100)(\.[0-9]{1,6})?$/;
const COUNT = /^[1-9][0-9]{0,5}$/;

type Field =
  | 'starting'
  | 'resetDays'
  | 'fee'
  | 'summaryAfter'
  | 'summaryAmount'
  | 'stopOut'
  | 'maxPositions'
  | 'orderDays'
  | 'challengeHold';

// How long a pending demo order waits: a number of days, or until it is cancelled.
const UNLIMITED = 'unlimited';

const fields: { field: Field; key: DemoSettingKey; valid: (value: string) => boolean }[] = [
  {
    field: 'starting',
    key: 'demo.starting_balance',
    valid: (v) => USDT.test(v) && /[1-9]/.test(v),
  },
  { field: 'resetDays', key: 'demo.reset_period', valid: (v) => COUNT.test(v) },
  {
    field: 'fee',
    key: 'demo.performance_fee',
    valid: (v) => PERCENT.test(v) && Number(v) <= 100,
  },
  { field: 'summaryAfter', key: 'demo.summary_after_trades', valid: (v) => COUNT.test(v) },
  {
    field: 'summaryAmount',
    key: 'demo.summary_amount',
    valid: (v) => USDT.test(v) && /[1-9]/.test(v),
  },
  {
    field: 'stopOut',
    key: 'demo.stop_out_percent',
    valid: (v) => /^(0|[1-9][0-9]?)(\.[0-9]{1,2})?$/.test(v) && Number(v) <= 99,
  },
  { field: 'maxPositions', key: 'demo.max_open_positions', valid: (v) => COUNT.test(v) },
  {
    field: 'orderDays',
    key: 'demo.pending_order_days',
    valid: (v) => v === UNLIMITED || COUNT.test(v),
  },
  { field: 'challengeHold', key: 'demo.challenge_min_hold_minutes', valid: (v) => COUNT.test(v) },
];

/** A stored value as the field shows it: durations in days, decimals without trailing zeros. */
function shown(key: DemoSettingKey, value: string | null): string {
  if (value === null) return '';
  if (key === 'demo.reset_period') return periodDays(value) ?? '';
  return value.includes('.') ? value.replace(/\.?0+$/, '') : value;
}

/** The demo values: the admin changes any of them, with a reason and a fresh code. */
export function DemoSettingsForm({
  current,
  versions,
}: {
  current: DemoSettings;
  versions: DemoSettingVersions;
}) {
  const t = useTranslations('admin.demo.settings');
  const action = useAction();
  const initial = Object.fromEntries(
    fields.map(({ field, key }) => [field, shown(key, current[key])]),
  ) as Record<Field, string>;
  const [values, setValues] = useState(initial);
  const unlimitedDays = values.orderDays === UNLIMITED;
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [problems, setProblems] = useState<Partial<Record<Field | 'reason' | 'code', boolean>>>({});

  const changed = fields.filter(({ field }) => values[field].trim() !== initial[field]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (changed.length === 0) {
      action.setOutcome({ kind: 'done', text: t('nothing') });
      return;
    }
    const found: typeof problems = {
      reason: !isReason(reason),
      code: !SIX_DIGITS.test(code),
    };
    for (const { field, valid } of changed) found[field] = !valid(values[field].trim());
    setProblems(found);
    if (Object.values(found).some(Boolean) || !(await action.verifyCode(code))) return;
    const changes = changed.map(({ field, key }) => ({
      key,
      value: key === 'demo.reset_period' ? `P${values[field].trim()}D` : values[field].trim(),
      // The version this change replaces; null for a value set for the first time.
      expected_version: versions[key],
    }));
    const ok = await action.run(
      (requestId) =>
        supabaseBrowser().rpc('set_settings', {
          p_changes: changes,
          p_reason: reason.trim(),
          p_request_id: requestId,
        }),
      () => t('saved'),
    );
    setCode('');
    if (ok) setReason('');
  }

  const resetRaw = current['demo.reset_period'];
  return (
    <form className="flex flex-col gap-4" noValidate onSubmit={submit}>
      <OutcomeNotice outcome={action.outcome} />
      {fields.map(({ field, key }) => (
        <div key={field} className="flex flex-col gap-3">
          {field === 'orderDays' && (
            <Switch
              label={t('orderUnlimited')}
              checked={unlimitedDays}
              onChange={(event) =>
                setValues({
                  ...values,
                  orderDays: event.target.checked
                    ? UNLIMITED
                    : initial.orderDays === UNLIMITED
                      ? ''
                      : initial.orderDays,
                })
              }
            />
          )}
          {!(field === 'orderDays' && unlimitedDays) && (
            <TextField
              label={t(field)}
              inputMode={
                field === 'resetDays' ||
                field === 'summaryAfter' ||
                field === 'maxPositions' ||
                field === 'orderDays' ||
                field === 'challengeHold'
                  ? 'numeric'
                  : 'decimal'
              }
              autoComplete="off"
              placeholder={current[key] === null ? t('notSet') : undefined}
              value={values[field]}
              onChange={(event) => setValues({ ...values, [field]: event.target.value })}
              {...((field === 'starting' ||
                field === 'resetDays' ||
                field === 'fee' ||
                field === 'stopOut' ||
                field === 'orderDays' ||
                field === 'challengeHold') && {
                hint:
                  field === 'resetDays' && resetRaw && periodDays(resetRaw) === null
                    ? `${t('resetDaysHint')} (${resetRaw})`
                    : t(`${field}Hint`),
              })}
              {...(problems[field] && { error: t('invalid') })}
            />
          )}
        </div>
      ))}
      <ReasonField value={reason} onChange={setReason} error={Boolean(problems.reason)} />
      <AppCodeField value={code} onChange={setCode} error={Boolean(problems.code)} />
      <div>
        <Button type="submit" busy={action.busy}>
          {t('save')}
        </Button>
      </div>
    </form>
  );
}

/** The note under "if it were real", in both languages, with a fresh code. */
export function DemoNoteForm({ current }: { current: SiteText | null }) {
  const t = useTranslations('admin.demo.note');
  const action = useAction();
  const [ar, setAr] = useState(current?.text_ar ?? '');
  const [en, setEn] = useState(current?.text_en ?? '');
  const [code, setCode] = useState('');
  const [problems, setProblems] = useState<{ ar?: boolean; en?: boolean; code?: boolean }>({});
  const fits = (value: string) => value.trim().length >= 1 && value.trim().length <= 1000;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = { ar: !fits(ar), en: !fits(en), code: !SIX_DIGITS.test(code) };
    setProblems(found);
    if (found.ar || found.en || found.code || !(await action.verifyCode(code))) return;
    await action.run(
      (requestId) =>
        supabaseBrowser().rpc('admin_set_site_text', {
          p_key: 'demo.summary_note',
          p_text_ar: ar.trim(),
          p_text_en: en.trim(),
          p_request_id: requestId,
        }),
      () => t('saved'),
    );
    setCode('');
  }

  return (
    <form className="flex flex-col gap-4" noValidate onSubmit={submit}>
      <OutcomeNotice outcome={action.outcome} />
      <TextAreaField
        label={t('ar')}
        dir="rtl"
        rows={3}
        maxLength={1000}
        value={ar}
        onChange={(event) => setAr(event.target.value)}
        {...(problems.ar && { error: t('error') })}
      />
      <TextAreaField
        label={t('en')}
        dir="ltr"
        rows={3}
        maxLength={1000}
        value={en}
        onChange={(event) => setEn(event.target.value)}
        {...(problems.en && { error: t('error') })}
      />
      <AppCodeField value={code} onChange={setCode} error={Boolean(problems.code)} />
      <div>
        <Button type="submit" busy={action.busy}>
          {t('save')}
        </Button>
      </div>
    </form>
  );
}
