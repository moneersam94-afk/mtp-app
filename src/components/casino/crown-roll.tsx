'use client';

import { Crown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { ChoiceGroup, CodeField, Radio } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import {
  allowedChance,
  betProblem,
  chipsText,
  hundredthsText,
  previewRoll,
  thresholdFor,
  type RollTerms,
} from '@/lib/casino/roll';
import { realHint } from '@/lib/casino/real';
import { TradingDecimal as D } from '@/lib/money/trading';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { cn } from '@/lib/utils';

import { BetField } from './bet-stepper';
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
  result: number;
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
  'chance_out_of_range',
] as const;

/**
 * Crown Roll in the demo. The preview is display only; the result, the win and the payout
 * come from the database, which plays the round with the player's seed pair.
 */
export function CrownRoll({
  terms,
  chips,
  recent,
  space = 'demo',
}: {
  terms: RollTerms;
  chips: string;
  /** This game's latest rounds, newest first. */
  recent: CasinoRound[];
  space?: Space;
}) {
  const t = useTranslations('casino.roll');
  const g = useTranslations('casino.real.game');
  const real = space === 'real';
  const router = useRouter();
  const safety = useSafetyHints(space);
  const sound = useCasinoSound();
  const reveal = useReveal();
  const [bet, setBet] = useState('');
  const [chance, setChance] = useState(terms.default_chance);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [round, setRound] = useState<Round | null>(null);
  // Where the number started: the last result, or 0 before the first round.
  const [from, setFrom] = useState(0);
  // The last good chance, so the slider stays put while the text is half typed.
  const [sliderAt, setSliderAt] = useState(terms.default_chance);
  const [problem, setProblem] = useState<string | null>(null);
  // The request id of a bet that may not have reached the database: asking again with the
  // same bet plays it once, and a different bet is a new request.
  const attempt = useRef<{ key: string; id: string } | null>(null);

  const hundredths = allowedChance(chance, terms);
  const betError = bet === '' ? null : betProblem(bet, terms, chips);
  const ready = terms.open && hundredths !== null && bet !== '' && betError === null;
  const preview =
    hundredths === null ? null : previewRoll(terms, hundredths, betError ? null : bet || null);
  const threshold = hundredths === null ? null : thresholdFor(hundredths, over);

  async function play() {
    if (busy || reveal.running || !ready || hundredths === null || threshold === null) return;
    sound.prime();
    setBusy(true);
    setProblem(null);
    safety.reset();
    const key = `${bet}|${threshold}|${over}`;
    if (attempt.current?.key !== key) attempt.current = { key, id: crypto.randomUUID() };
    const args = {
      p_bet: bet,
      p_threshold: threshold,
      p_over: over,
      p_request_id: attempt.current.id,
    };
    const client = supabaseBrowser();
    // Real rounds answer with the casino balance, demo rounds with the chips.
    const { data, error } = real
      ? await client.rpc('play_casino_real_roll', args)
      : await client.rpc('play_casino_demo_roll', args);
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
      result: played.result,
      won: played.won,
      payout: played.payout,
      chips: 'balance' in played ? played.balance : played.chips,
    };
    setFrom(round?.result ?? 0);
    setRound(next);
    sound.start();
    // The number only plays toward the result the database gave. The chips card, the seeds
    // and the recent rounds belong to the page, which updates once the reveal is over.
    reveal.start(1000, () => {
      sound.end(next.won);
      router.refresh();
    });
  }

  function changeChance(text: string) {
    setChance(text);
    if (allowedChance(text, terms) !== null) setSliderAt(text);
  }

  const shown =
    round === null
      ? null
      : reveal.running
        ? Math.round(from + (round.result - from) * reveal.progress)
        : round.result;
  const markerAt = shown === null ? null : shown / 100;

  return (
    <section
      aria-labelledby="roll-title"
      className="flex flex-col gap-4 rounded-2xl bg-card p-4 sm:p-5"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-gold"
        >
          <Crown className="size-5" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="roll-title" className="text-lg font-semibold">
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
          <bdi
            dir="ltr"
            className="tabular-nums"
            {...(round && !reveal.running && { 'data-testid': 'roll-number' })}
          >
            {shown === null ? '—' : hundredthsText(shown)}
          </bdi>
        </p>
        <div dir="ltr" className="flex flex-col gap-1">
          <svg
            aria-hidden="true"
            viewBox="0 0 100 22"
            preserveAspectRatio="none"
            className="h-8 w-full"
          >
            <rect x="0" y="16" width="100" height="6" className="fill-card" />
            {threshold !== null && (
              <rect
                x={over ? (threshold + 1) / 100 : 0}
                y="16"
                width={over ? 100 - (threshold + 1) / 100 : threshold / 100}
                height="6"
                className="fill-gold/35"
              />
            )}
          </svg>
          {markerAt !== null && (
            <svg aria-hidden="true" width="100%" height="22" className="-mt-8 overflow-visible">
              <svg x={`${markerAt}%`} overflow="visible">
                <path
                  transform="translate(-13 0)"
                  d="M2 18 L4 6 L9 11 L13 3 L17 11 L22 6 L24 18 Z"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                  className="fill-gold stroke-background"
                />
              </svg>
            </svg>
          )}
          <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
            {[0, 25, 50, 75, 100].map((tick) => (
              <span key={tick}>{tick}</span>
            ))}
          </div>
        </div>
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
        <ChoiceGroup legend={t('side')}>
          <Radio
            name="roll-side"
            label={t('under')}
            checked={!over}
            onChange={() => setOver(false)}
          />
          <Radio name="roll-side" label={t('over')} checked={over} onChange={() => setOver(true)} />
        </ChoiceGroup>
        <CodeField
          label={t('chance')}
          hint={t('chanceHint', { min: terms.min_chance, max: terms.max_chance })}
          inputMode="decimal"
          value={chance}
          onChange={(event) => changeChance(event.target.value.trim())}
          {...(hundredths === null && {
            error: t('chanceError', { min: terms.min_chance, max: terms.max_chance }),
          })}
        />

        <input
          type="range"
          aria-label={t('chance')}
          min={terms.min_chance}
          max={terms.max_chance}
          step="0.01"
          value={sliderAt}
          onChange={(event) => changeChance(D(event.target.value).toFixed(2))}
          className="h-11 w-full accent-gold"
        />

        {preview && threshold !== null && (
          <dl
            data-testid="roll-preview"
            className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl bg-muted p-4"
          >
            <div className="flex min-w-0 flex-col">
              <dt className="text-sm text-muted-foreground">{t('multiplier')}</dt>
              <dd className="font-semibold">
                <bdi dir="ltr" className="tabular-nums">
                  ×{chipsText(preview.multiplier)}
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
              {t(over ? 'winOver' : 'winUnder', { threshold: hundredthsText(threshold) })}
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
          {t('roll')}
        </Button>
      </form>

      {/* The verdict is announced once the reveal is over, never the counting numbers. */}
      <div aria-live="polite" data-testid="roll-result">
        {round && !reveal.running && (
          <div
            data-won={round.won}
            className={cn(
              'flex flex-col gap-2 rounded-xl bg-muted p-4 motion-safe:animate-fade-in',
              round.won && 'ring-2 ring-gold',
            )}
          >
            <Verdict won={round.won} bet={round.bet} payout={round.payout} />
            <p>
              {t('paid')}:{' '}
              <bdi dir="ltr" className="tabular-nums" data-testid="roll-payout">
                {chipsText(round.payout)}
              </bdi>
            </p>
            <p>
              {real ? g('balanceNow') : t('chipsNow')}:{' '}
              <bdi dir="ltr" className="tabular-nums" data-testid="roll-chips">
                {chipsText(round.chips)}
              </bdi>
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
