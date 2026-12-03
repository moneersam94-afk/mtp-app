import { createBrowserClient } from '@supabase/ssr';

import type { Database } from '@/types/database';

import { supabasePublishableKey, supabaseUrl } from './env';

/** The browser's Supabase client. The session lives in cookies, shared with the server. */
export function supabaseBrowser() {
  return createBrowserClient<Database>(supabaseUrl, supabasePublishableKey);
}
