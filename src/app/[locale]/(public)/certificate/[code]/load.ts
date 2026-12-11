import { cache } from 'react';

import type { AcademyCertificate } from '@/lib/academy';
import { supabaseServer } from '@/lib/supabase/server';

/** One certificate by its code, read once per request for the page and its metadata. */
export const loadCertificate = cache(async (code: string) => {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('get_academy_certificate', { p_code: code });
  return { certificate: data as unknown as AcademyCertificate | null, failed: Boolean(error) };
});
