'use client';

import { ShieldCheck } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { useRouter } from '@/i18n/navigation';
import { realHint } from '@/lib/casino/real';
import { supabaseBrowser } from '@/lib/supabase/browser';

/**
 * The casino risk text, in the person's language (the other one when it is missing), and the
 * button that records they read the latest version. The database refuses an older version.
 */
export function DisclosureCard({
  version,
  bodyAr,
  bodyEn,
}: {
  version: number;
  bodyAr: string;
  bodyEn: string;
}) {
  const t = useTranslations('casino.real.disclosure');
  const errors = useTranslations('casino.real.errors');
  const locale = useLocale();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<'not_latest' | 'error' | null>(null);
  const body = (locale === 'ar' ? bodyAr || bodyEn : bodyEn || bodyAr).trim();

  async function accept() {
    setBusy(true);
    setProblem(null);
    const { error } = await supabaseBrowser().rpc('accept_casino_disclosure', {
      p_version: version,
    });
    setBusy(false);
    if (error) {
      // A newer text was published: reading the page again shows it.
      if (realHint(error.hint) === 'not_latest') {
        setProblem('not_latest');
        router.refresh();
      } else setProblem('error');
      return;
    }
    router.refresh();
  }

  return (
    <section
      aria-labelledby="casino-disclosure-title"
      data-testid="casino-disclosure"
      className="flex flex-col gap-4 rounded-2xl bg-card p-4 sm:p-5"
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-gold"
        >
          <ShieldCheck className="size-5" />
        </span>
        <h2 id="casino-disclosure-title" className="text-lg font-semibold">
          {t('title')}
        </h2>
      </div>
      <p className="text-muted-foreground">{t('intro')}</p>
      <div className="max-h-96 overflow-y-auto rounded-xl bg-muted p-4 whitespace-pre-line">
        {body}
      </div>
      {problem && (
        <Notice kind="error" title={problem === 'error' ? t('error') : errors('not_latest')} />
      )}
      <Button size="large" busy={busy} onClick={() => void accept()} className="self-start">
        {t('accept')}
      </Button>
    </section>
  );
}
