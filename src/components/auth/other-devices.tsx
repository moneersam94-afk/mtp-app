'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { useReady } from '@/lib/use-ready';

/** Signs the account out everywhere but here (task 1.9e). The list of devices comes later. */
export function OtherDevices() {
  const t = useTranslations('auth');
  const [done, setDone] = useState<'ok' | 'failed' | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = useReady();

  async function signOutOthers() {
    setDone(null);
    setBusy(true);
    const { error } = await supabaseBrowser().auth.signOut({ scope: 'others' });
    setBusy(false);
    setDone(error ? 'failed' : 'ok');
  }

  return (
    <section aria-labelledby="devices-title" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="devices-title" className="text-lg font-semibold">
          {t('devices.title')}
        </h2>
        <p className="text-muted-foreground">{t('devices.intro')}</p>
      </div>
      {done === 'ok' && <Notice title={t('devices.done')} />}
      {done === 'failed' && <Notice kind="error" title={t('errors.generic')} />}
      <div>
        <Button
          variant="secondary"
          onClick={() => void signOutOthers()}
          busy={busy}
          disabled={!ready}
        >
          {t('devices.signOutOthers')}
        </Button>
      </div>
    </section>
  );
}
