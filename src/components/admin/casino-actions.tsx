'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { CodeField, TextField } from '@/components/ui/field';
import {
  casinoSettingName,
  previewWheel,
  type CasinoSettingGroup,
} from '@/lib/admin/casino-settings';
import { decimalText, settingText, settingValue } from '@/lib/admin/house-settings';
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
