'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Switch, TextField } from '@/components/ui/field';
import { Group } from '@/components/ui/list';
import { supabaseBrowser } from '@/lib/supabase/browser';

export type DeliveryScheduleValue = {
  timezone?: string;
  quiet_start?: string | null;
  quiet_end?: string | null;
  digest_time?: string | null;
};

export function DeliverySchedule({ initial }: { initial: DeliveryScheduleValue }) {
  const t = useTranslations('notifications.preferences');
  const [quiet, setQuiet] = useState(Boolean(initial.quiet_start));
  const [start, setStart] = useState(initial.quiet_start ?? '');
  const [end, setEnd] = useState(initial.quiet_end ?? '');
  const [digest, setDigest] = useState(Boolean(initial.digest_time));
  const [digestTime, setDigestTime] = useState(initial.digest_time ?? '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<'saved' | 'saveFailed' | null>(null);
  const [timezone, setTimezone] = useState(initial.timezone ?? '');

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setMessage(null);
    if (quiet && start === end) {
      setMessage('saveFailed');
      return;
    }
    setBusy(true);
    try {
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const { error } = await supabaseBrowser().rpc('set_my_delivery_schedule', {
        p_timezone: zone,
        ...(quiet ? { p_quiet_start: start, p_quiet_end: end } : {}),
        ...(digest ? { p_digest_time: digestTime } : {}),
      });
      if (error) throw error;
      setTimezone(zone);
      setMessage('saved');
    } catch {
      setMessage('saveFailed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Group title={t('deliverySchedule')}>
      <form className="space-y-3 py-3" onSubmit={(event) => void save(event)}>
        <p className="text-sm text-muted-foreground">{t('localTime')}</p>
        {timezone && (
          <p className="text-sm text-muted-foreground">
            <bdi>{timezone}</bdi>
          </p>
        )}
        <Switch
          label={t('quietHours')}
          checked={quiet}
          onChange={(e) => setQuiet(e.target.checked)}
        />
        {quiet && (
          <div className="space-y-3">
            <TextField
              label={t('quietStart')}
              type="time"
              required
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
            <TextField
              label={t('quietEnd')}
              type="time"
              required
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
            <p className="text-sm text-muted-foreground">{t('quietHint')}</p>
          </div>
        )}
        <Switch
          label={t('dailyDigest')}
          checked={digest}
          onChange={(e) => setDigest(e.target.checked)}
        />
        {digest && (
          <div className="space-y-3">
            <TextField
              label={t('digestTime')}
              type="time"
              required
              value={digestTime}
              onChange={(e) => setDigestTime(e.target.value)}
            />
            <p className="text-sm text-muted-foreground">{t('digestHint')}</p>
          </div>
        )}
        <Button type="submit" busy={busy}>
          {t('saveSchedule')}
        </Button>
        {message && (
          <p
            role={message === 'saved' ? 'status' : 'alert'}
            className={
              message === 'saved' ? 'text-sm text-muted-foreground' : 'text-sm text-destructive'
            }
          >
            {t(message)}
          </p>
        )}
      </form>
    </Group>
  );
}
