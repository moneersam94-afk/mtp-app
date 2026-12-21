'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { authMark } from '@/lib/auth/timing';

// A Supabase ceremony may already have changed cookies. Recover in a fresh page,
// allowing the server to re-check MFA, without racing a duplicate submission.
export function useAuthTimeout(active: boolean, ms = 35_000) {
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (!active) return;
    const until = Date.now() + ms;
    function check() {
      if (Date.now() >= until) {
        authMark('request-timeout');
        setExpired(true);
      }
    }
    const timer = setTimeout(check, ms);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pageshow', check);
    };
  }, [active, ms]);
  return expired;
}

export function AuthRetry() {
  const t = useTranslations('auth.check');
  return (
    <div className="flex flex-col gap-4">
      <p role="alert">{t('slow')}</p>
      <Button onClick={() => window.location.reload()}>{t('reload')}</Button>
    </div>
  );
}
