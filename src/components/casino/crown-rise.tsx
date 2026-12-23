'use client';

import { TrendingUp } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { CodeField } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import { betProblem, chipsText } from '@/lib/casino/roll';
import { allowedTarget, previewRise, type RiseTerms } from '@/lib/casino/rise-wheel';
import { realHint } from '@/lib/casino/real';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { cn } from '@/lib/utils';

import { useSafetyHints } from './safety-hints';
import type { Space } from './space';

type Round = { stop: string; target: string; won: boolean; payout: string; chips: string };

/** What the database says went wrong, by its hint. */
const KNOWN = [
  'game_closed',
  'too_fast',
  'bet_too_small',
  'not_enough_chips',
  'target_out_of_range',
] as const;

/**
 * Crown Rise in the demo. The preview is display only; the stop, the win and the payout come
 * from the database. There is no cash-out: the round is decided by the target alone.
 */
export function CrownRise({
  terms,
  chips,
  space = 'demo',
}: {
  terms: RiseTerms;
  chips: string;
  space?: Space;
}) {
  const t = useTranslations('casino.rise');
  const g = useTranslations('casino.real.game');
  const real = space === 'real';
  const router = useRouter();
  const safety = useSafetyHints(space);
  const [bet, setBet] = useState('');
  const [target, setTarget] = useState(terms.default_target);
  const [busy, setBusy] = useState(false);
  const [round, setRound] = useState<Round | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // The request id of a bet that may not have reached the database (same rule as Crown Roll).
  const attempt = useRef<{ key: string; id: string } | null>(null);

  const aim = allowedTarget(target, terms);
  const betError = bet === '' ? null : betProblem(bet, terms, chips);
  const ready = terms.open && aim !== null && bet !== '' && betError === null;
  const preview = aim === null ? null : previewRise(terms, aim, betError ? null : bet || null);

  async function play() {
    if (busy || !ready || aim === null) return;
    setBusy(true);
    setProblem(null);
    safety.reset();
    const key = `${bet}|${aim}`;
    if (attempt.current?.key !== key) attempt.current = { key, id: crypto.randomUUID() };
    const args = { p_bet: bet, p_target: aim, p_request_id: attempt.current.id };
    const client = supabaseBrowser();
    const { data, error } = real
      ? await client.rpc('play_casino_real_rise', args)
      : await client.rpc('play_casino_demo_rise', args);
    setBusy(false);
    const played = data?.[0];
    if (error || !played) {
      if (safety.handle(error?.hint)) return;
      const hint = real ? realHint(error?.hint) : KNOWN.find((known) => known === error?.hint);
      setProblem(hint ?? (error?.message === 'The bet is a number' ? 'betNumber' : 'error'));
      return;
    }
    attempt.current = null;
    setRound({
      stop: played.stop,
      target: played.target,
      won: played.won,
      payout: played.payout,
      chips: 'balance' in played ? played.balance : played.chips,
    });
    router.refresh();
  }

  return (
    <section
      aria-labelledby="rise-title"
      className="flex flex-col gap-4 rounded-2xl bg-card p-4 sm:p-5"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-gold"
        >
          <TrendingUp className="size-5" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="rise-title" className="text-lg font-semibold">
            {t('title')}
          </h2>
          <p className="text-muted-foreground">{t('intro')}</p>
        </div>
      </div>

      {!terms.open && <Notice title={t('closed')} />}

      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void play();
        }}
      >
        <CodeField
          label={t('bet')}
          hint={(real ? g : t)('betHint', { min: chipsText(terms.min_bet) })}
          inputMode="decimal"
          value={bet}
          onChange={(event) => setBet(event.target.value.trim())}
          {...(betError && { error: (real ? g : t)(`betErrors.${betError}`) })}
        />
        <CodeField
          label={t('target')}
          hint={t('targetHint', {
            min: chipsText(terms.min_target),
            max: chipsText(terms.max_target),
          })}
          inputMode="decimal"
          value={target}
          onChange={(event) => setTarget(event.target.value.trim())}
          {...(aim === null && {
            error: t('targetError', {
              min: chipsText(terms.min_target),
              max: chipsText(terms.max_target),
            }),
          })}
        />

        {preview && (
          <dl
            data-testid="rise-preview"
            className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl bg-muted p-4"
          >
            <div className="flex min-w-0 flex-col">
              <dt className="text-sm text-muted-foreground">{t('chance')}</dt>
              <dd className="font-semibold">
                <bdi dir="ltr" className="tabular-nums">
                  {chipsText(preview.chance)}%
                </bdi>
              </dd>
            </div>
            <div className="flex min-w-0 flex-col">
              <dt className="text-sm text-muted-foreground">{t('payoutIfWin')}</dt>
              <dd className="font-semibold wrap-anywhere">
                <bdi dir="ltr" className="tabular-nums">
                  {preview.payout ? chipsText(preview.payout) : '—'}
                </bdi>
              </dd>
            </div>
            <p className="col-span-2 text-sm text-muted-foreground">
              {t('winRule', { target: chipsText(aim ?? target) })}
            </p>
          </dl>
        )}

        {safety.ui}
        {problem && (
          <Notice
            kind="error"
            title={real ? g(`errors.${problem as 'error'}`) : t(`errors.${problem as 'error'}`)}
          />
        )}

        <Button type="submit" size="large" busy={busy} disabled={!ready}>
          {t('play')}
        </Button>
      </form>

      {/* Announced when the round arrives. With reduced motion it simply appears. */}
      <div aria-live="polite" data-testid="rise-result">
        {round && (
          <div
            data-won={round.won}
            className="flex flex-col gap-2 rounded-xl bg-muted p-4 motion-safe:animate-fade-in"
          >
            <p className="text-sm text-muted-foreground">{t('result')}</p>
            <p className="amount-hero font-semibold">
              <bdi dir="ltr" className="tabular-nums" data-testid="rise-stop">
                ×{round.stop}
              </bdi>
            </p>
            <p className="text-sm text-muted-foreground">
              {t('targetWas')} <bdi dir="ltr">×{chipsText(round.target)}</bdi>
            </p>
            <p className={cn('font-semibold', round.won ? 'text-profit' : 'text-loss')}>
              {round.won ? t('won') : t('lost')}
            </p>
            <p>
              {t('paid')}:{' '}
              <bdi dir="ltr" className="tabular-nums" data-testid="rise-payout">
                {chipsText(round.payout)}
              </bdi>
            </p>
            <p>
              {real ? g('balanceNow') : t('chipsNow')}:{' '}
              <bdi dir="ltr" className="tabular-nums" data-testid="rise-chips">
                {chipsText(round.chips)}
              </bdi>
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
