import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';

import type { Database } from '@/types/database';

import { supabasePublishableKey, supabaseUrl } from './env';

/** A Supabase client acting as the signed-in visitor, for server code and server actions. */
export async function supabaseServer() {
  const store = await cookies();
  return createServerClient<Database>(supabaseUrl, supabasePublishableKey, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) store.set(name, value, options);
        } catch {
          // A page cannot set cookies while it renders. The proxy has already refreshed the
          // session for this request, so nothing is lost.
        }
      },
    },
  });
}
