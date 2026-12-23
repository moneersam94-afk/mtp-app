'use client';

import { Minus, Plus, TrendingUp } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { CodeField } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import { betProblem, chipsText } from '@/lib/casino/roll';
import {
  allowedTarget,
  previewRise,
  RISE_K,
  riseDurationMs,
  type RiseTerms,
} from '@/lib/casino/rise-wheel';
import { stepTarget } from '@/lib/casino/steps';
import { realHint } from '@/lib/casino/real';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { cn } from '@/lib/utils';

import { BetField, StepButton } from './bet-stepper';
import type { CasinoRound } from './recent-rounds';
import { RecentStrip } from './recent-strip';
import { RevealStage } from './reveal-stage';
import { useSafetyHints } from './safety-hints';
import { useCasinoSound } from './sound';
import { SoundToggle } from './sound-toggle';
import type { Space } from './space';
import { useReveal } from './use-reveal';
import { Verdict } from './verdict';

type Round = {
  bet: string;
  stop: string;
  target: string;
  won: boolean;
  payout: string;
  chips: string;
};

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
  recent,
  space = 'demo',
}: {
  terms: RiseTerms;
  chips: string;
  /** This game's latest rounds, newest first. */
  recent: CasinoRound[];
  space?: Space;
}) {
  const t = useTranslations('casino.rise');
  const p = useTranslations('casino.play');
  const g = useTranslations('casino.real.game');
  const real = space === 'real';
  const router = useRouter();
  const safety = useSafetyHints(space);
  const sound = useCasinoSound();
  const reveal = useReveal();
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
    if (busy || reveal.running || !ready || aim === null) return;
    sound.prime();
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
    const next: Round = {
      bet,
      stop: played.stop,
      target: played.target,
      won: played.won,
      payout: played.payout,
      chips: 'balance' in played ? played.balance : played.chips,
    };
    setRound(next);
    sound.start();
    // The curve only climbs to the stop the database gave, at the same speed every round.
    reveal.start(riseDurationMs(next.stop), () => {
      sound.end(next.won);
      router.refresh();
    });
  }

  // Display only: where the curve is now, from its time. Ends exactly on the stop.
  const stopAt = round ? Number(round.stop) : 1;
  const m =
    round === null ? 1 : reveal.running ? Math.exp((RISE_K * reveal.elapsed) / 1000) : stopAt;
  const goal = Number(round?.target ?? aim ?? terms.default_target);
  const ended = round !== null && !reveal.running;
  const tone = ended && !round.won ? 'loss' : m >= goal ? 'profit' : 'gold';
  const yMax = Math.max(goal * 1.5, m * 1.15);
  const seconds = Math.log(m) / RISE_K;
  const xMax = Math.max(3, seconds * 1.1);
  const X = (time: number) => (time / xMax) * 330 + 5;
  // A plain (not log) scale, so the climb curves upward the way a rise feels.
  const Y = (value: number) => 180 - ((value - 1) / (yMax - 1)) * 170;
  const points = Array.from({ length: 41 }, (_, i) => {
    const time = (seconds * i) / 40;
    return `${X(time).toFixed(1)} ${Y(Math.exp(RISE_K * time)).toFixed(1)}`;
  });
  const colors = {
    gold: { line: 'stroke-gold', area: 'fill-gold/15', dot: 'fill-gold' },
    profit: { line: 'stroke-profit', area: 'fill-profit/15', dot: 'fill-profit' },
    loss: { line: 'stroke-loss', area: 'fill-loss/15', dot: 'fill-loss' },
  }[tone];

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
        <SoundToggle on={sound.on} onToggle={sound.toggle} />
      </div>

      <RecentStrip rows={recent} />

      <RevealStage running={reveal.running} onSkip={reveal.skip}>
        {round && !reveal.running && <p className="text-sm text-muted-foreground">{t('result')}</p>}
        <p className="text-center amount-hero font-semibold">
          <bdi dir="ltr" className="tabular-nums" {...(ended && { 'data-testid': 'rise-stop' })}>
            ×{ended && round ? round.stop : m.toFixed(2)}
          </bdi>
        </p>
        <svg aria-hidden="true" viewBox="0 0 340 190" className="w-full">
          <line
            x1="5"
            x2="335"
            y1={Y(goal).toFixed(1)}
            y2={Y(goal).toFixed(1)}
            strokeDasharray="5 4"
            className="stroke-gold"
          />
          {round && (
            <>
              <path
                d={`M 5 180 L ${points.join(' L ')} L ${X(seconds).toFixed(1)} 180 Z`}
                className={colors.area}
              />
              <path
                d={`M ${points.join(' L ')}`}
                fill="none"
                strokeWidth="3"
                className={colors.line}
              />
              <circle
                cx={X(seconds).toFixed(1)}
                cy={Y(m).toFixed(1)}
                r="5"
                className={colors.dot}
              />
            </>
          )}
        </svg>
      </RevealStage>

      {!terms.open && <Notice title={t('closed')} />}

      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void play();
        }}
      >
        <BetField
          label={t('bet')}
          hint={(real ? g : t)('betHint', { min: chipsText(terms.min_bet) })}
          value={bet}
          min={terms.min_bet}
          last={round?.bet ?? recent[0]?.bet ?? null}
          disabled={reveal.running}
          onChange={setBet}
          error={betError ? (real ? g : t)(`betErrors.${betError}`) : undefined}
        />
        <div className="flex items-start gap-2">
          <StepButton
            label={p('targetLess')}
            disabled={reveal.running}
            onClick={() => setTarget(stepTarget(target, terms, -1, terms.default_target))}
          >
            <Minus aria-hidden="true" className="size-5" />
          </StepButton>
          <div className="min-w-0 flex-1">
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
          </div>
          <StepButton
            label={p('targetMore')}
            disabled={reveal.running}
            onClick={() => setTarget(stepTarget(target, terms, 1, terms.default_target))}
          >
            <Plus aria-hidden="true" className="size-5" />
          </StepButton>
        </div>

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

        <Button type="submit" size="large" busy={busy} disabled={!ready || reveal.running}>
          {t('play')}
        </Button>
      </form>

      {/* The verdict is announced once the reveal is over, never the counting numbers. */}
      <div aria-live="polite" data-testid="rise-result">
        {ended && (
          <div
            data-won={round.won}
            className={cn(
              'flex flex-col gap-2 rounded-xl bg-muted p-4 motion-safe:animate-fade-in',
              round.won && 'ring-2 ring-gold',
            )}
          >
            <Verdict won={round.won} bet={round.bet} payout={round.payout} />
            <p className="text-sm text-muted-foreground">
              {t('targetWas')} <bdi dir="ltr">×{chipsText(round.target)}</bdi>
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
