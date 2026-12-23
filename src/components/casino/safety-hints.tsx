'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { Sheet } from '@/components/ui/overlay';
import { Link, useRouter } from '@/i18n/navigation';
import { chipsText } from '@/lib/casino/roll';
import { minutesSince } from '@/lib/casino/safety';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { casinoBase, type Space } from './space';
import { useDurationLabel } from './use-duration-label';

type Session = { startedAt: string | null; result: string | null };

/** What the person sees at a reminder: the session time and the net result, then their choice. */
function ReminderBody({ onDone, space }: { onDone: () => void; space: Space }) {
  const t = useTranslations('casino.safety.reminder');
  const real = useTranslations('casino.real');
  const duration = useDurationLabel();
  const router = useRouter();
  // `undefined` while loading, `null` when it could not be read.
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    void supabaseBrowser()
      .rpc('get_my_casino_safety')
      .then(({ data, error }) => {
        const row = data?.[0];
        if (!current) return;
        setSession(
          error || !row
            ? null
            : {
                startedAt: row.session_started_at,
                // Demo chips and real USDT are kept apart; each space shows its own result.
                result: space === 'real' ? row.session_result_real : row.session_result,
              },
        );
      });
    return () => {
      current = false;
    };
  }, [space]);

  async function goOn() {
    setBusy(true);
    setFailed(false);
    const { error } = await supabaseBrowser().rpc('continue_my_casino_session');
    setBusy(false);
    if (error) {
      setFailed(true);
      return;
    }
    onDone();
    router.refresh();
  }

  if (session === undefined) return <p className="text-muted-foreground">{t('loading')}</p>;
  if (session === null) return <Notice kind="error" title={t('error')} />;

  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted-foreground">{t('text')}</p>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl bg-muted p-4">
        <div className="flex min-w-0 flex-col">
          <dt className="text-sm text-muted-foreground">{t('time')}</dt>
          <dd className="font-semibold" data-testid="reminder-time">
            {session.startedAt ? duration.minutes(minutesSince(session.startedAt)) : '—'}
          </dd>
        </div>
        <div className="flex min-w-0 flex-col">
          <dt className="text-sm text-muted-foreground">{t('result')}</dt>
          <dd className="font-semibold wrap-anywhere">
            {session.result === null ? (
              '—'
            ) : (
              <>
                <bdi dir="ltr" className="tabular-nums">
                  {chipsText(session.result)}
                </bdi>{' '}
                {space === 'real' ? real('unit') : t('unit')}
              </>
            )}
          </dd>
        </div>
      </dl>
      {failed && <Notice kind="error" title={t('error')} />}
      <div className="flex flex-wrap justify-end gap-2">
        <Link
          href={`${casinoBase(space)}/limits`}
          className="inline-flex min-h-11 pressable items-center rounded-lg px-3 font-semibold underline underline-offset-4"
        >
          {t('stop')}
        </Link>
        <Button busy={busy} onClick={() => void goOn()}>
          {t('continue')}
        </Button>
      </div>
    </div>
  );
}

/** The reality check. Opened by a play that was refused for it, and on load when it is due. */
export function ReminderDialog({
  open,
  onOpenChange,
  space = 'demo',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  space?: Space;
}) {
  const t = useTranslations('casino.safety.reminder');
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={t('title')} closeLabel={t('close')}>
      <ReminderBody space={space} onDone={() => onOpenChange(false)} />
    </Sheet>
  );
}

/** Opens the reminder as the page loads, when the database says one is due. */
export function ReminderOnLoad({ space = 'demo' }: { space?: Space }) {
  const [open, setOpen] = useState(true);
  return <ReminderDialog open={open} onOpenChange={setOpen} space={space} />;
}

/**
 * What a game does with the responsible-play hints of a refused round. `handle` returns true
 * when the hint was one of them; `ui` holds the notice or the reminder to show.
 */
export function useSafetyHints(space: Space = 'demo') {
  const t = useTranslations('casino.safety');
  const router = useRouter();
  const [notice, setNotice] = useState<'countryBlocked' | 'sessionLimit' | null>(null);
  const [reminder, setReminder] = useState(false);

  function handle(hint: string | undefined): boolean {
    setNotice(null);
    if (hint === 'locked' || hint === 'age_required') {
      // The page then shows the age card or the closed card.
      router.refresh();
    } else if (hint === 'reminder_due') setReminder(true);
    else if (hint === 'country_blocked') setNotice('countryBlocked');
    else if (hint === 'session_limit') setNotice('sessionLimit');
    else {
      // The page then shows why real money closed or what still blocks the person; the text stays too.
      if (hint === 'casino_closed' || hint === 'not_eligible') router.refresh();
      return false;
    }
    return true;
  }

  const ui: ReactNode = (
    <>
      {notice && <Notice kind="error" title={t(notice)} />}
      <ReminderDialog open={reminder} onOpenChange={setReminder} space={space} />
    </>
  );
  return { handle, reset: () => setNotice(null), ui };
}
