'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { TextField } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import { adminErrorKey, isReason, type AdminErrorKey } from '@/lib/admin/trades';
import type { Instrument } from '@/lib/admin/load';
import { supabaseBrowser } from '@/lib/supabase/browser';

/** Switches instruments on and off for new trades, each change with a reason. */
export function InstrumentSwitches({ instruments }: { instruments: Instrument[] }) {
  const t = useTranslations('admin');
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AdminErrorKey | null>(null);

  async function submit(event: FormEvent, instrument: Instrument) {
    event.preventDefault();
    if (!isReason(reason)) {
      setReasonError(true);
      return;
    }
    setReasonError(false);
    setBusy(true);
    const { error: failed } = await supabaseBrowser().rpc('set_instrument_enabled', {
      p_key: instrument.key,
      p_enabled: !instrument.is_enabled,
      p_reason: reason.trim(),
    });
    setBusy(false);
    if (failed) {
      setError(adminErrorKey(failed));
      return;
    }
    setEditing(null);
    setError(null);
    router.refresh();
  }

  return (
    <section aria-labelledby="instruments-title" className="flex flex-col gap-2">
      <h2 id="instruments-title" className="text-lg font-semibold">
        {t('trades.instruments.title')}
      </h2>
      <p className="text-muted-foreground">{t('trades.instruments.hint')}</p>
      {error && <Notice kind="error" title={t(`errors.${error}`)} />}
      <ul className="divide-y rounded-xl bg-card px-4">
        {instruments.map((instrument) => (
          <li key={instrument.key} className="flex flex-col gap-3 py-2" data-testid="instrument">
            <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4">
              <bdi dir="ltr" className="font-semibold">
                {instrument.key}
              </bdi>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span className={instrument.is_enabled ? undefined : 'text-muted-foreground'}>
                  {t(instrument.is_enabled ? 'trades.instruments.on' : 'trades.instruments.off')}
                </span>
                {editing !== instrument.key && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setEditing(instrument.key);
                      setReason('');
                      setReasonError(false);
                      setError(null);
                    }}
                  >
                    {t(
                      instrument.is_enabled
                        ? 'trades.instruments.turnOff'
                        : 'trades.instruments.turnOn',
                    )}
                  </Button>
                )}
              </div>
            </div>
            {editing === instrument.key && (
              <form
                className="flex flex-col gap-3 pb-2"
                onSubmit={(event) => submit(event, instrument)}
                noValidate
              >
                <TextField
                  label={t('trades.reason')}
                  hint={t('trades.reasonHint')}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  {...(reasonError && { error: t('errors.reason') })}
                />
                <div className="flex flex-wrap gap-3">
                  <Button type="submit" busy={busy}>
                    {t('trades.instruments.confirm')}
                  </Button>
                  <Button variant="plain" onClick={() => setEditing(null)}>
                    {t('trades.instruments.cancel')}
                  </Button>
                </div>
              </form>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
