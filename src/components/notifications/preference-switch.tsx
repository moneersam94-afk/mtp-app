'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Switch } from '@/components/ui/field';
import { supabaseBrowser } from '@/lib/supabase/browser';

/**
 * One category on one channel. It saves at once; if the database refuses, the switch goes
 * back and says so.
 */
export function PreferenceSwitch({
  category,
  channel,
  label,
  initial,
}: {
  category: string;
  channel: string;
  label: string;
  initial: boolean;
}) {
  const t = useTranslations('notifications.preferences');
  const [enabled, setEnabled] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  async function change(next: boolean) {
    setEnabled(next);
    setSaving(true);
    setFailed(false);
    const { error } = await supabaseBrowser().rpc('set_my_notification_preference', {
      p_category: category,
      p_channel: channel,
      p_enabled: next,
    });
    setSaving(false);
    if (error) {
      setEnabled(!next);
      setFailed(true);
    }
  }

  return (
    <div>
      <Switch
        label={label}
        checked={enabled}
        aria-busy={saving || undefined}
        data-testid="preference-switch"
        data-category={category}
        data-channel={channel}
        onChange={(event) => void change(event.target.checked)}
      />
      {failed && (
        <p role="alert" className="pb-2 text-sm text-destructive">
          {t('saveFailed')}
        </p>
      )}
    </div>
  );
}
