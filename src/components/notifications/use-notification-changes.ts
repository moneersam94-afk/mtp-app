'use client';

import type { RealtimeChannel } from '@supabase/supabase-js';
import { useEffect, useRef } from 'react';

import { supabaseBrowser } from '@/lib/supabase/browser';

/** Sent on the window when the account's notifications changed, for every screen to follow. */
export const NOTIFICATIONS_CHANGED = 'mtp:notifications-changed';
/**
 * Sent on the window when this page marked notifications read. The bell reads its number
 * again at once, without waiting for Realtime, which can come late or not at all.
 */
export const NOTIFICATIONS_READ = 'mtp:notifications-read';

/**
 * Calls `onChange` when one of the account's notifications is added or read, here or in
 * another tab, and when the page comes back into view. Realtime only says that something
 * changed; what is shown is always read again from the database.
 */
export function useNotificationChanges(userId: string, onChange: () => void) {
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  });

  useEffect(() => {
    const supabase = supabaseBrowser();
    let channel: RealtimeChannel | null = null;
    let stopped = false;

    void (async () => {
      // Realtime checks the row rules with the person's own token.
      await supabase.realtime.setAuth();
      if (stopped) return;
      channel = supabase
        .channel(`notifications:${userId}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'notifications',
            filter: `user_id=eq.${userId}`,
          },
          () => latest.current(),
        )
        .subscribe();
    })();

    const onVisible = () => {
      if (document.visibilityState === 'visible') latest.current();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVisible);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [userId]);
}
