import { getTranslations } from 'next-intl/server';
import { cache } from 'react';

import { Notice } from '@/components/ui/display';
import { supabaseServer } from '@/lib/supabase/server';

/** Whether the admin turned maintenance on (setting platform.maintenance_mode); read once per request. */
const readMaintenance = cache(async () => {
  const supabase = await supabaseServer();
  const { data } = await supabase.rpc('get_platform_notice');
  return (
    typeof data === 'object' && data !== null && !Array.isArray(data) && data.maintenance === true
  );
});

/** Shown on every screen while maintenance is on. Sign-in and withdrawals keep working. */
export async function MaintenanceBanner() {
  if (!(await readMaintenance())) return null;
  const t = await getTranslations('shell.maintenance');
  return (
    <div data-testid="maintenance-banner">
      <Notice title={t('title')}>{t('body')}</Notice>
    </div>
  );
}
