'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { CodeField, Switch } from '@/components/ui/field';
import type { DemoInstrumentValues } from '@/lib/admin/demo-settings';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { AppCodeField, OutcomeNotice, SIX_DIGITS, useAction } from './trade-actions';

// What the database accepts; it checks them all again.
const LEVERAGE = /^([1-9][0-9]{0,2}|1000)$/;
const SPREAD = /^[0-9](\.[0-9]{1,4})?$/;
const USDT = /^(0|[1-9][0-9]{0,13})(\.[0-9]{1,6})?$/;

type Field = 'maxLeverage' | 'spread' | 'minMargin' | 'maxMargin';

const trimmed = (value: string | null) =>
  value === null ? '' : value.includes('.') ? value.replace(/\.?0+$/, '') : value;

/**
 * One market's personal demo trading values, with a fresh code. The market opens only once
 * every value is set and it is switched on; open positions keep the terms they opened with.
 */
export function DemoInstrumentForm({ current }: { current: DemoInstrumentValues }) {
  const t = useTranslations('admin.demo.instruments');
  const action = useAction();
  const [enabled, setEnabled] = useState(current.enabled);
  const [values, setValues] = useState<Record<Field, string>>({
    maxLeverage: current.max_leverage === null ? '' : String(current.max_leverage),
    spread: trimmed(current.spread_percent),
    minMargin: trimmed(current.min_margin),
    maxMargin: trimmed(current.max_margin),
  });
  const [code, setCode] = useState('');
  const [problems, setProblems] = useState<Partial<Record<Field | 'code' | 'missing', boolean>>>(
    {},
  );

  const set = (field: Field, value: string) => setValues({ ...values, [field]: value });

  async function submit(event: FormEvent) {
    event.preventDefault();
    const v = Object.fromEntries(
      Object.entries(values).map(([key, value]) => [key, value.trim()]),
    ) as Record<Field, string>;
    const positive = (value: string) => USDT.test(value) && /[1-9]/.test(value);
    const found: typeof problems = {
      maxLeverage: v.maxLeverage !== '' && !LEVERAGE.test(v.maxLeverage),
      spread: v.spread !== '' && !SPREAD.test(v.spread),
      minMargin: v.minMargin !== '' && !positive(v.minMargin),
      maxMargin: v.maxMargin !== '' && !positive(v.maxMargin),
      missing: enabled && Object.values(v).some((value) => value === ''),
      code: !SIX_DIGITS.test(code),
    };
    setProblems(found);
    if (Object.values(found).some(Boolean) || !(await action.verifyCode(code))) return;
    await action.run(
      (requestId) =>
        supabaseBrowser().rpc('admin_set_demo_instrument', {
          p_symbol: current.symbol,
          p_enabled: enabled,
          // An empty field stays empty in the database.
          p_max_leverage: v.maxLeverage,
          p_spread_percent: v.spread,
          p_min_margin: v.minMargin,
          p_max_margin: v.maxMargin,
          p_request_id: requestId,
        }),
      () => t('saved', { symbol: current.symbol }),
    );
    setCode('');
  }

  const fields: { field: Field; label: string; hint?: string; numeric?: boolean }[] = [
    { field: 'maxLeverage', label: t('maxLeverage'), numeric: true },
    { field: 'spread', label: t('spread'), hint: t('spreadHint') },
    { field: 'minMargin', label: t('minMargin') },
    { field: 'maxMargin', label: t('maxMargin') },
  ];

  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={submit}
      data-testid={`demo-instrument-${current.symbol}`}
    >
      <OutcomeNotice outcome={action.outcome} />
      <Switch
        label={t('enabled')}
        checked={enabled}
        onChange={(event) => setEnabled(event.target.checked)}
      />
      {fields.map(({ field, label, hint, numeric }) => (
        <CodeField
          key={field}
          label={label}
          inputMode={numeric ? 'numeric' : 'decimal'}
          autoComplete="off"
          placeholder={values[field] === '' ? t('notSet') : undefined}
          value={values[field]}
          onChange={(event) => set(field, event.target.value)}
          {...(hint && { hint })}
          {...(problems[field] && { error: t('invalid') })}
        />
      ))}
      {problems.missing && <p className="text-sm text-destructive">{t('incomplete')}</p>}
      <AppCodeField value={code} onChange={setCode} error={Boolean(problems.code)} />
      <div>
        <Button type="submit" busy={action.busy}>
          {t('save', { symbol: current.symbol })}
        </Button>
      </div>
    </form>
  );
}
