'use client';

import { Lock, ShieldCheck } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { ConfirmDialog } from '@/components/ui/overlay';
import { LocalTime } from '@/components/wallet/local-time';
import { useRouter } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { useDurationLabel } from './use-duration-label';

const cardClass = 'flex flex-col gap-4 rounded-2xl bg-card p-4 sm:p-5';

function CardHead({ icon: Icon, id, title }: { icon: typeof Lock; id: string; title: string }) {
  return (
    <div className="flex items-center gap-3">
      <span
        aria-hidden="true"
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-gold"
      >
        <Icon className="size-5" />
      </span>
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
    </div>
  );
}

/** Shown instead of the games until the person confirms the minimum age (the sentence is a placeholder until L3). */
export function AgeCard({ minAge }: { minAge: number }) {
  const t = useTranslations('casino.safety.age');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function confirm() {
    setBusy(true);
    setFailed(false);
    const { error } = await supabaseBrowser().rpc('confirm_my_casino_age', { p_min_age: minAge });
    setBusy(false);
    // `age_changed` means the minimum moved while the page was open: reading it again shows the new one.
    if (error && error.hint !== 'age_changed') {
      setFailed(true);
      return;
    }
    router.refresh();
  }

  return (
    <section aria-labelledby="casino-age-title" data-testid="casino-age" className={cardClass}>
      <CardHead icon={ShieldCheck} id="casino-age-title" title={t('title')} />
      <p>{t('text', { age: minAge })}</p>
      {failed && <Notice kind="error" title={t('error')} />}
      <Button size="large" busy={busy} onClick={() => void confirm()} className="self-start">
        {t('button')}
      </Button>
    </section>
  );
}

/** Shown instead of the games during a break or a self-exclusion. Nothing here ends it early. */
export function LockedCard({
  kind,
  until,
  permanent,
  canReopen,
  reopensAt,
  raiseWait,
}: {
  kind: 'break' | 'exclusion';
  until: string | null;
  permanent: boolean;
  canReopen: boolean;
  reopensAt: string | null;
  raiseWait: string;
}) {
  const t = useTranslations('casino.safety.locked');
  const locale = useLocale() as Locale;
  const duration = useDurationLabel();
  const router = useRouter();
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<'nothing' | 'error' | null>(null);

  async function reopen() {
    setBusy(true);
    setProblem(null);
    const { error } = await supabaseBrowser().rpc('request_my_casino_reopen', {
      p_request_id: requestId,
    });
    setBusy(false);
    if (error) {
      setProblem(error.hint === 'nothing_to_reopen' ? 'nothing' : 'error');
      return;
    }
    setRequestId(crypto.randomUUID());
    router.refresh();
  }

  return (
    <section
      aria-labelledby="casino-locked-title"
      data-testid="casino-locked"
      className={cardClass}
    >
      <CardHead
        icon={Lock}
        id="casino-locked-title"
        title={t(kind === 'break' ? 'breakTitle' : 'exclusionTitle')}
      />
      <p>
        {permanent || !until
          ? t('permanent')
          : t.rich('until', { date: () => <LocalTime iso={until} locale={locale} /> })}
      </p>
      <p className="text-muted-foreground">{t('history')}</p>
      {problem && <Notice kind="error" title={t(problem)} />}
      {canReopen ? (
        <ConfirmDialog
          trigger={
            <Button size="large" busy={busy} className="self-start">
              {t('reopen')}
            </Button>
          }
          title={t('reopenTitle')}
          text={t('reopenText', { wait: duration.iso(raiseWait) })}
          cancelLabel={t('cancel')}
          confirmLabel={t('confirm')}
          onConfirm={() => void reopen()}
        />
      ) : (
        reopensAt && (
          <p>
            {t.rich('reopensAt', { date: () => <LocalTime iso={reopensAt} locale={locale} /> })}
          </p>
        )
      )}
    </section>
  );
}
