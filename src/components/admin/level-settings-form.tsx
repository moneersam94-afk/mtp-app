'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { SelectField, Switch, TextField } from '@/components/ui/field';
import {
  UNLIMITED,
  formatDuration,
  isDurationAmount,
  isFixed,
  isSettingNumber,
  parseDuration,
  shownNumber,
  type DurationUnit,
  type SettingRow,
} from '@/lib/admin/level-settings';
import { isReason, localInputToIso } from '@/lib/admin/trades';
import { supabaseBrowser } from '@/lib/supabase/browser';

import {
  AppCodeField,
  OutcomeNotice,
  ReasonField,
  SIX_DIGITS,
  useAction,
  type Outcome,
} from './trade-actions';

/** The answer to an action here: the database's two refusals that need their own words. */
export function LevelOutcome({ outcome }: { outcome: Outcome | null }) {
  const t = useTranslations('admin.levels.errors');
  if (outcome?.kind === 'error' && outcome.key === 'conflict') {
    return (
      <Notice
        kind="error"
        title={outcome.detail?.includes('notice') ? t('noticeNeeded') : t('conflict')}
      />
    );
  }
  return <OutcomeNotice outcome={outcome} />;
}

export type FieldGroup = { title: string; keys: string[] };

const lastPart = (key: string) => key.slice(key.lastIndexOf('.') + 1);

/** What the form holds for a stored value: text for numbers, 'true'/'false', an amount for durations. */
function initialText(row: SettingRow): string {
  if (row.value_type === 'boolean') return typeof row.value === 'boolean' ? String(row.value) : '';
  if (row.value_type === 'duration') {
    return parseDuration(typeof row.value === 'string' ? row.value : null)?.amount ?? '';
  }
  return row.value === UNLIMITED ? UNLIMITED : shownNumber(row.value);
}

const initialUnit = (row: SettingRow): DurationUnit =>
  parseDuration(typeof row.value === 'string' ? row.value : null)?.unit ?? 'days';

/**
 * A group of settings changed together: one reason, one fresh code. Raising a fee needs the
 * notice period; the database refuses it until the owner has set one, and this says so.
 */
export function LevelSettingsForm({
  rows,
  groups,
  testId,
}: {
  rows: Record<string, SettingRow>;
  groups: FieldGroup[];
  testId: string;
}) {
  const t = useTranslations('admin.levels');
  const action = useAction();
  const keys = groups.flatMap((group) => group.keys).filter((key) => rows[key]);
  const editable = keys.filter((key) => !isFixed(rows[key]!));
  const initial = Object.fromEntries(keys.map((key) => [key, initialText(rows[key]!)]));
  const initialUnits = Object.fromEntries(keys.map((key) => [key, initialUnit(rows[key]!)]));
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [units, setUnits] = useState<Record<string, DurationUnit>>(initialUnits);
  const [effective, setEffective] = useState('');
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [problems, setProblems] = useState<Record<string, boolean>>({});

  const changed = editable.filter(
    (key) =>
      values[key]!.trim() !== initial[key] ||
      (rows[key]!.value_type === 'duration' &&
        values[key]!.trim() &&
        units[key] !== initialUnits[key]),
  );

  function valid(key: string): boolean {
    const row = rows[key]!;
    const text = values[key]!.trim();
    if (row.value_type === 'boolean') return true;
    if (row.value_type === 'duration') return isDurationAmount(text);
    return isSettingNumber(row, text);
  }

  function sent(key: string): unknown {
    const row = rows[key]!;
    const text = values[key]!.trim();
    if (row.value_type === 'boolean') return text === 'true';
    if (row.value_type === 'duration') return formatDuration({ amount: text, unit: units[key]! });
    return text;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (changed.length === 0) {
      action.setOutcome({ kind: 'done', text: t('nothing') });
      return;
    }
    const at = localInputToIso(effective);
    const found: Record<string, boolean> = {
      reason: !isReason(reason),
      code: !SIX_DIGITS.test(code),
      effective: Boolean(effective) && (!at || new Date(at).getTime() <= Date.now()),
    };
    for (const key of changed) found[key] = !valid(key);
    setProblems(found);
    if (Object.values(found).some(Boolean) || !(await action.verifyCode(code))) return;
    const changes = changed.map((key) => ({
      key,
      value: sent(key),
      // The version this change replaces; null for a value set for the first time.
      expected_version: rows[key]!.version_id ?? null,
    }));
    const ok = await action.run(
      (requestId) =>
        supabaseBrowser().rpc('set_settings', {
          p_changes: changes as never,
          p_reason: reason.trim(),
          p_request_id: requestId,
          ...(at && { p_effective_at: at }),
        }),
      () => t('saved'),
    );
    setCode('');
    if (ok) setReason('');
  }

  function field(key: string) {
    const row = rows[key]!;
    const name = lastPart(key);
    // Keys built from the setting's name; every one is in the messages (hints only for some).
    const loose = t as unknown as ((key: string) => string) & { has(key: string): boolean };
    const label = loose(`fields.${name}`);
    const hint = loose.has(`hints.${name}`) ? loose(`hints.${name}`) : undefined;
    const error = problems[key] ? t('invalid') : undefined;
    const raw = typeof row.value === 'string' ? row.value : null;

    if (isFixed(row)) {
      return (
        <p key={key} className="flex flex-wrap justify-between gap-2" data-testid={`fixed-${key}`}>
          <span className="font-semibold">{label}</span>
          <span className="tabular-nums" dir="ltr">
            {shownNumber(row.value)}
          </span>
        </p>
      );
    }
    if (row.value_type === 'boolean') {
      return (
        <Switch
          key={key}
          label={label}
          checked={values[key] === 'true'}
          onChange={(event) =>
            setValues({ ...values, [key]: event.target.checked ? 'true' : 'false' })
          }
        />
      );
    }
    if (row.value_type === 'duration') {
      const unreadable = raw !== null && parseDuration(raw) === null;
      return (
        <div key={key} className="flex items-end gap-3">
          <div className="min-w-0 flex-1">
            <TextField
              label={label}
              inputMode="numeric"
              autoComplete="off"
              placeholder={row.value === null ? t('notSet') : undefined}
              value={values[key]!}
              onChange={(event) => setValues({ ...values, [key]: event.target.value })}
              {...(unreadable ? { hint: `${t('durationHint')} (${raw})` } : hint && { hint })}
              {...(error && { error })}
            />
          </div>
          <SelectField
            label={t('unit')}
            value={units[key]!}
            onChange={(event) => setUnits({ ...units, [key]: event.target.value as DurationUnit })}
          >
            <option value="days">{t('days')}</option>
            <option value="months">{t('months')}</option>
          </SelectField>
        </div>
      );
    }
    const isUnlimited = values[key] === UNLIMITED;
    const unit = row.unit === 'percent' ? ' (%)' : row.unit === 'usdt' ? ' (USDT)' : '';
    // A level's withdrawal limit with no value uses the platform's; once set it cannot be cleared.
    const numberHint =
      name === 'daily_withdrawal_limit'
        ? [hint, row.value === null ? t('usesPlatformLimit') : t('cannotClear')]
            .filter(Boolean)
            .join(' ')
        : hint;
    return (
      <div key={key} className="flex flex-col gap-3">
        {row.allows_unlimited && (
          <Switch
            label={`${label}: ${t('unlimited')}`}
            checked={isUnlimited}
            onChange={(event) =>
              setValues({
                ...values,
                [key]: event.target.checked
                  ? UNLIMITED
                  : initial[key] === UNLIMITED
                    ? ''
                    : initial[key]!,
              })
            }
          />
        )}
        {!isUnlimited && (
          <TextField
            label={`${label}${unit}`}
            inputMode={row.value_type === 'integer' ? 'numeric' : 'decimal'}
            autoComplete="off"
            dir="ltr"
            placeholder={row.value === null ? t('notSet') : undefined}
            value={values[key]!}
            onChange={(event) => setValues({ ...values, [key]: event.target.value })}
            {...(numberHint && { hint: numberHint })}
            {...(error && { error })}
          />
        )}
      </div>
    );
  }

  return (
    <form className="flex flex-col gap-4" noValidate onSubmit={submit} data-testid={testId}>
      <LevelOutcome outcome={action.outcome} />
      {groups.map((group) => (
        <fieldset key={group.title} className="flex flex-col gap-3 rounded-xl border p-4">
          <legend className="px-2 font-semibold">{group.title}</legend>
          {group.keys.filter((key) => rows[key]).map(field)}
        </fieldset>
      ))}
      <TextField
        type="datetime-local"
        label={t('effective')}
        hint={t('effectiveHint')}
        value={effective}
        onChange={(event) => setEffective(event.target.value)}
        {...(problems.effective && { error: t('invalid') })}
      />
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
