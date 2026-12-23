import { createClient } from '@supabase/supabase-js';

import { supabasePublishableKey, supabaseUrl } from '@/lib/supabase/env';
import type { Database } from '@/types/database';

// Asked every few minutes by the outside uptime monitor and the status page (production plan,
// 2026-12-22). It says only whether this server can reach the database through the API: no
// data, no version, no reason. Never cached, so every check is a real one.
export const dynamic = 'force-dynamic';

const TIMEOUT_MS = 5000;

export async function GET() {
  const supabase = createClient<Database>(supabaseUrl, supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  let ok = false;
  try {
    const { data, error } = await supabase
      .rpc('health_check')
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    ok = !error && data === true;
  } catch {
    // A network failure or the timeout: the same answer as an error.
  }
  return Response.json(
    { status: ok ? 'ok' : 'down' },
    { status: ok ? 200 : 503, headers: { 'cache-control': 'no-store' } },
  );
}
