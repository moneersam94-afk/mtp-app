'use client';

import { RotateCcw } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { ConfirmDialog } from '@/components/ui/overlay';
import { LocalTime } from '@/components/wallet/local-time';
import { useRouter } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { parseUsdt } from '@/lib/money';
import { formatUsdt } from '@/lib/money/format';
import { supabaseBrowser } from '@/lib/supabase/browser';

/**
 * Putting the free demo balance back to the starting balance. The database decides whether
 * the period has passed; the button only mirrors that.
 */
export function DemoReset({
  startingBalance,
  nextResetAt,
  allowed,
}: {
  startingBalance: string;
  nextResetAt: string;
  /** Whether the period had passed when the page was made; the database checks it again. */
  allowed: boolean;
}) {
  const t = useTranslations('demo.reset');
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<'done' | 'tooSoon' | 'error' | null>(null);
  const amount = formatUsdt(parseUsdt(startingBalance), 'short').text;

  async function reset() {
    setBusy(true);
    setOutcome(null);
    const { error } = await supabaseBrowser().rpc('reset_my_demo', { p_request_id: requestId });
    setBusy(false);
    if (error) {
      setOutcome(error.hint === 'reset_too_soon' ? 'tooSoon' : 'error');
      return;
    }
    setOutcome('done');
    setRequestId(crypto.randomUUID());
    router.refresh();
  }

  return (
    <section
      aria-labelledby="demo-reset-title"
      className="flex flex-col gap-3 rounded-2xl bg-card p-4 sm:p-5"
    >
      {/* With large text on a narrow screen the text moves under the icon, so it keeps
          the card's full width and words stay whole. */}
      <div className="flex flex-wrap items-start gap-3">
        <span
          aria-hidden="true"
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-tint text-on-tint"
        >
          <RotateCcw className="size-5" />
        </span>
        <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1 wrap-break-word">
          <h2 id="demo-reset-title" className="text-lg font-semibold">
            {t('title')}
          </h2>
          <p className="text-muted-foreground">{t('text', { amount })}</p>
        </div>
      </div>
      {outcome &&
        (outcome === 'done' ? (
          <Notice title={t('done')} />
        ) : (
          <Notice kind="error" title={t(outcome)} />
        ))}
      {allowed && outcome !== 'done' ? (
        <ConfirmDialog
          trigger={
            <Button variant="secondary" busy={busy} className="self-start">
              {t('button')}
            </Button>
          }
          title={t('confirmTitle')}
          text={t('confirmText', { amount })}
          cancelLabel={t('cancel')}
          confirmLabel={t('confirm')}
          onConfirm={reset}
        />
      ) : (
        <p data-testid="demo-next-reset" className="text-sm text-muted-foreground">
          {t('nextAt')} <LocalTime iso={nextResetAt} locale={locale} />
        </p>
      )}
    </section>
  );
}
