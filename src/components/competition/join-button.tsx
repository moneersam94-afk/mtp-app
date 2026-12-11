'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { useRouter } from '@/i18n/navigation';
import { supabaseBrowser } from '@/lib/supabase/browser';

const reasons = ['join_closed', 'competition_closed', 'feature_closed', 'failed'] as const;
type Reason = (typeof reasons)[number];

/** Joins the competition: the database opens the competition account with its balance. */
export function JoinButton({ id }: { id: number }) {
  const t = useTranslations('competition');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Reason | null>(null);

  async function join() {
    setBusy(true);
    setError(null);
    const { error: refused } = await supabaseBrowser().rpc('join_competition', {
      p_competition: id,
    });
    if (refused) {
      setBusy(false);
      const hint = refused.hint as Reason | undefined;
      setError(
        refused.code === 'PT503'
          ? 'feature_closed'
          : hint && (reasons as readonly string[]).includes(hint)
            ? hint
            : 'failed',
      );
      return;
    }
    router.push({ pathname: '/demo/trading', query: { competition: String(id) } });
    router.refresh();
  }

  return (
    <div className="flex flex-col items-start gap-3">
      {error && <Notice kind="error" title={t(`errors.${error}`)} />}
      <Button onClick={join} disabled={busy} data-testid="competition-join">
        {t('join')}
      </Button>
    </div>
  );
}
