'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Notice } from '@/components/ui/display';
import { Switch } from '@/components/ui/field';
import { supabaseBrowser } from '@/lib/supabase/browser';

/**
 * Whether the person appears in the landing page's activity list (task 1.13). Takes effect
 * at once; the database keeps the choice (supabase/migrations/..._public_activity.sql).
 */
export function ActivityVisibility({ initial }: { initial: boolean }) {
  const t = useTranslations('profile');
  const [shown, setShown] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function change(next: boolean) {
    setBusy(true);
    setFailed(false);
    setShown(next);
    const { error } = await supabaseBrowser().rpc('set_my_activity_visibility', { p_show: next });
    if (error) {
      setShown(!next);
      setFailed(true);
    }
    setBusy(false);
  }

  return (
    <div className="flex flex-col gap-2">
      <Switch
        label={t('activity.switch')}
        checked={shown}
        disabled={busy}
        onChange={(event) => void change(event.target.checked)}
        data-testid="activity-switch"
      />
      <p className="text-sm text-muted-foreground">{t('activity.hint')}</p>
      {failed && <Notice kind="error" title={t('activity.failed')} />}
    </div>
  );
}
