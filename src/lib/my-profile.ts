import { cache } from 'react';

import { avatarUrl } from '@/lib/avatar';
import { supabaseUrl } from '@/lib/supabase/env';
import { supabaseServer } from '@/lib/supabase/server';

export type MyProfile = {
  username: string | null;
  avatarPath: string | null;
  avatarUrl: string | null;
  /** Null until the name is changed once: the first choice is not counted. */
  changedAt: string | null;
  /** When the name may change again; null when it may change now. */
  nextChangeAt: string | null;
};

/**
 * The signed-in account's name and picture (task 1.9c), read once per request however many
 * layouts and pages ask. Null when it cannot be read: the screens then do without.
 */
export const readMyProfile = cache(async (): Promise<MyProfile | null> => {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('get_my_profile');
  const row = data?.[0];
  if (error || !row) return null;
  return {
    username: row.username ?? null,
    avatarPath: row.avatar_path ?? null,
    avatarUrl: avatarUrl(supabaseUrl, row.avatar_path),
    changedAt: row.username_changed_at ?? null,
    nextChangeAt: row.next_change_at ?? null,
  };
});
