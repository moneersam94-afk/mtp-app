'use client';

import { Bell, PlusSquare, Share } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Group } from '@/components/ui/list';
import { iosNeedsInstall, pushKey, pushSupported } from '@/lib/push-subscription';
import { supabaseBrowser } from '@/lib/supabase/browser';

type State =
  'loading' | 'install' | 'unsupported' | 'unavailable' | 'denied' | 'off' | 'on' | 'error';

export function PushDevice({ publicKey }: { publicKey: string }) {
  const t = useTranslations('notifications.preferences');
  const [state, setState] = useState<State>('loading');
  const [registration, setRegistration] = useState<ServiceWorkerRegistration | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (iosNeedsInstall()) return setState('install');
      if (!pushSupported()) return setState('unsupported');
      if (!publicKey) return setState('unavailable');
      if (Notification.permission === 'denied') return setState('denied');
      try {
        await navigator.serviceWorker.register('/sw.js', { scope: '/' });
        const ready = await navigator.serviceWorker.ready;
        const current = await ready.pushManager.getSubscription();
        const { data, error } = current
          ? await supabaseBrowser().rpc('has_my_push_subscription', {
              p_endpoint: current.endpoint,
            })
          : { data: false, error: null };
        if (error) throw error;
        if (!active) return;
        setRegistration(ready);
        setState(data ? 'on' : 'off');
      } catch {
        if (active) setState('error');
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [publicKey]);

  async function toggle() {
    if (!registration) return;
    setBusy(true);
    setFailed(false);
    try {
      const supabase = supabaseBrowser();
      if (state === 'on') {
        const current = await registration.pushManager.getSubscription();
        if (current) {
          const { error } = await supabase.rpc('remove_my_push_subscription', {
            p_endpoint: current.endpoint,
          });
          if (error) throw error;
          await current.unsubscribe().catch(() => false);
        }
        setState('off');
      } else {
        // Call subscribe inside the button gesture; iOS requires a direct user interaction.
        const subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: pushKey(publicKey),
        });
        const keys = subscription.toJSON().keys;
        if (!keys?.p256dh || !keys.auth) throw new Error('Missing subscription keys');
        const { data, error } = await supabase.rpc('register_my_push_subscription', {
          p_endpoint: subscription.endpoint,
          p_p256dh: keys.p256dh,
          p_auth: keys.auth,
        });
        if (error) throw error;
        if (!data) {
          // The endpoint belongs to a different account. The next user gesture creates a new one.
          await subscription.unsubscribe();
          throw new Error('Subscription already belongs to another account');
        }
        setState('on');
      }
    } catch {
      if (Notification.permission === 'denied') setState('denied');
      else setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Group title={t('pushDevice')}>
      <div className="space-y-3 py-3">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {t(`pushState.${state}`)}
        </p>
        {state === 'install' && (
          <ol className="space-y-3">
            <li className="flex items-center gap-3">
              <Share aria-hidden="true" className="size-7 shrink-0 text-tint" />
              <span>{t('installShare')}</span>
            </li>
            <li className="flex items-center gap-3">
              <PlusSquare aria-hidden="true" className="size-7 shrink-0 text-tint" />
              <span>{t('installHome')}</span>
            </li>
            <li className="flex items-center gap-3">
              <Bell aria-hidden="true" className="size-7 shrink-0 text-tint" />
              <span>{t('installOpen')}</span>
            </li>
          </ol>
        )}
        {(state === 'off' || state === 'on') && (
          <Button
            type="button"
            variant={state === 'on' ? 'secondary' : 'primary'}
            busy={busy}
            onClick={() => void toggle()}
          >
            {t(state === 'on' ? 'disablePush' : 'enablePush')}
          </Button>
        )}
        {failed && (
          <p role="alert" className="text-sm text-destructive">
            {t('saveFailed')}
          </p>
        )}
      </div>
    </Group>
  );
}
