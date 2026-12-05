import { cache } from 'react';

import { supabaseServer } from '@/lib/supabase/server';

export type NotificationBadge = { userId: string; unread: number };

/**
 * The signed-in account and its unread count, for the bell in the top bar (task 1.10a). Read
 * once per request; null when signed out or when it cannot be read, and the bell is then left
 * out rather than showing a wrong number.
 */
export const readMyNotificationBadge = cache(async (): Promise<NotificationBadge | null> => {
  const supabase = await supabaseServer();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims.sub;
  if (!userId) return null;
  const { data, error } = await supabase.rpc('get_my_unread_count');
  if (error || typeof data !== 'number') return null;
  return { userId, unread: data };
});
