import { supabaseBrowser } from '@/lib/supabase/browser';

export function iosNeedsInstall(): boolean {
  const appleMobile =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone =
    (navigator as Navigator & { standalone?: boolean }).standalone ||
    window.matchMedia('(display-mode: standalone)').matches;
  return appleMobile && !standalone;
}

export function pushSupported(): boolean {
  return (
    window.isSecureContext &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function pushKey(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')), (char) =>
    char.charCodeAt(0),
  );
}

/** Local sign-out also removes the browser permission's endpoint. The session FK revokes it
 * on the server, including sign-out from other devices. Never block sign-out on push. */
export async function disconnectLocalPush(): Promise<void> {
  try {
    if (!pushSupported()) return;
    const registration = await navigator.serviceWorker.getRegistration('/');
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return;
    await Promise.allSettled([
      subscription.unsubscribe(),
      supabaseBrowser().rpc('remove_my_push_subscription', { p_endpoint: subscription.endpoint }),
    ]);
  } catch {
    // A session can still be revoked if the browser is offline or PushManager fails.
  }
}
