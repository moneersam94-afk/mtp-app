'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import type { Locale } from '@/i18n/routing';
import { SIGN_IN_PATH, withLocale } from '@/lib/auth/paths';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { disconnectLocalPush } from '@/lib/push-subscription';

export function SignOutButton({ locale }: { locale: Locale }) {
  const t = useTranslations('auth');
  const [busy, setBusy] = useState(false);

  return (
    <Button
      variant="secondary"
      busy={busy}
      onClick={async () => {
        setBusy(true);
        // Ends this session only; other devices stay signed in.
        await disconnectLocalPush();
        await supabaseBrowser().auth.signOut({ scope: 'local' });
        window.location.assign(withLocale(locale, SIGN_IN_PATH));
      }}
    >
      {t('signOut')}
    </Button>
  );
}
