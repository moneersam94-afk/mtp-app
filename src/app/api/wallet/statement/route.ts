import { supabaseServer } from '@/lib/supabase/server';
import { readHistoryFilter, statementCsv } from '@/lib/wallet/history';
import { loadStatement } from '@/lib/wallet/statement';

// The signed-in user's statement as CSV (task 1.4). The rows come from the database,
// which only ever returns the caller's own movements.
export async function GET(request: Request) {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const filter = { ...readHistoryFilter(params), before: null };
  const result = await loadStatement(await supabaseServer(), filter);

  const headers = { 'cache-control': 'private, no-store' };
  if ('error' in result) {
    const signedOut = result.error === '42501';
    return new Response(signedOut ? 'Sign in first' : 'The statement could not be made', {
      status: signedOut ? 401 : 500,
      headers,
    });
  }

  const name = `statement-${filter.from ?? 'start'}-to-${filter.to ?? new Date().toISOString().slice(0, 10)}.csv`;
  return new Response(statementCsv(result.rows), {
    headers: {
      ...headers,
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${name}"`,
      ...(result.truncated && { 'x-statement-truncated': 'true' }),
    },
  });
}
