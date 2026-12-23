'use client';

import { CircleDot } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { ChoiceGroup, Radio } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import { betProblem, chipsText } from '@/lib/casino/roll';
import { wheelPayouts, wheelRotation, type WheelTable } from '@/lib/casino/rise-wheel';
import { realHint } from '@/lib/casino/real';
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

type Round = { bet: string; multiplier: string; won: boolean; payout: string; chips: string };

/** What the database says went wrong, by its hint. */
const KNOWN = [
  'game_closed',
  'too_fast',
  'bet_too_small',
  'not_enough_chips',
  'table_unavailable',
] as const;

/**
 * Royal Wheel in the demo. The segments and what each would pay are display only; the segment
 * that comes up, the win and the payout come from the database.
 */
export function RoyalWheel({
  tables,
  chips,
  recent,
  space = 'demo',
}: {
  tables: WheelTable[];
  chips: string;
  /** This game's latest rounds, newest first. */
  recent: CasinoRound[];
  space?: Space;
}) {
  const t = useTranslations('casino.wheel');
  const g = useTranslations('casino.real.game');
  const real = space === 'real';
  const router = useRouter();
  const safety = useSafetyHints(space);
  const sound = useCasinoSound();
  const reveal = useReveal();
  const [rotation, setRotation] = useState(0);
  const [spinFrom, setSpinFrom] = useState(0);
  const [bet, setBet] = useState('');
  const [busy, setBusy] = useState(false);
  const [round, setRound] = useState<Round | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);

  // The first table unless the player picked another; the database checks the table again.
  const table = tables.find((candidate) => candidate.table_id === chosen) ?? tables[0];
  if (!table) {
    return (
      <section
        aria-labelledby="wheel-title"
        className="flex flex-col gap-4 rounded-2xl bg-card p-4 sm:p-5"
      >
        <h2 id="wheel-title" className="text-lg font-semibold">
          {t('title')}
        </h2>
        <Notice title={t('unavailable')} />
      </section>
    );
  }

  // The spin plays toward the rotation that centres the database's segment.
  const degrees = reveal.running ? spinFrom + (rotation - spinFrom) * reveal.progress : rotation;
  const betError = bet === '' ? null : betProblem(bet, table, chips);
  const ready = table.open && bet !== '' && betError === null;
  const payouts = bet !== '' && betError === null ? wheelPayouts(table.segments, bet) : null;

  async function play() {
    if (busy || reveal.running || !ready || !table) return;
    sound.prime();
    setBusy(true);
    setProblem(null);
    safety.reset();
    const key = `${bet}|${table.table_id}`;
    if (attempt.current?.key !== key) attempt.current = { key, id: crypto.randomUUID() };
    const args = { p_bet: bet, p_table: table.table_id, p_request_id: attempt.current.id };
    const client = supabaseBrowser();
    const { data, error } = real
      ? await client.rpc('play_casino_real_wheel', args)
      : await client.rpc('play_casino_demo_wheel', args);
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
      multiplier: played.multiplier,
      won: played.won,
      payout: played.payout,
      chips: 'balance' in played ? played.balance : played.chips,
    };
    // The wheel turns to the centre of the segment the database gave, the same way every round.
    setSpinFrom(rotation);
    setRotation(wheelRotation(rotation, played.segment, table.segments.length));
    setRound(next);
    sound.start();
    reveal.start(2800, () => {
      sound.end(next.won);
      router.refresh();
    });
  }

  return (
    <section
      aria-labelledby="wheel-title"
      className="flex flex-col gap-4 rounded-2xl bg-card p-4 sm:p-5"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-gold"
        >
          <CircleDot className="size-5" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="wheel-title" className="text-lg font-semibold">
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
            {...(round && !reveal.running && { 'data-testid': 'wheel-multiplier' })}
          >
            {round && !reveal.running ? `×${chipsText(round.multiplier)}` : '—'}
          </bdi>
        </p>
        <div dir="ltr" className="relative mx-auto aspect-square w-full max-w-75">
          <svg aria-hidden="true" viewBox="0 0 300 300" className="size-full">
            <g transform={`rotate(${degrees} 150 150)`}>
              {table.segments.map((multiplier, index) => {
                const count = table.segments.length;
                const angle = 360 / count;
                const point = (deg: number, radius: number) => {
                  const radians = (deg * Math.PI) / 180;
                  return `${(150 + radius * Math.sin(radians)).toFixed(2)} ${(150 - radius * Math.cos(radians)).toFixed(2)}`;
                };
                const middle = index * angle + angle / 2;
                const [x, y] = point(middle, count > 8 ? 108 : 96).split(' ');
                const value = Number(multiplier);
                // Few segments: the label lies across; many: along the radius, upright.
                // Where the label ends up once the wheel stops; any in the lower half turns
                // over there, so none reads upside down at rest.
                const rest = (((middle + rotation) % 360) + 360) % 360;
                const across = rest > 90 && rest < 270 ? middle + 180 : middle;
                const turn = count <= 8 ? across : rest > 180 ? middle + 90 : middle - 90;
                return (
                  <g key={index}>
                    <path
                      d={`M 150 150 L ${point(index * angle, 146)} A 146 146 0 0 1 ${point((index + 1) * angle, 146)} Z`}
                      strokeWidth="3"
                      className={cn(
                        'stroke-background',
                        value > 1
                          ? 'fill-gold-shine'
                          : value > 0
                            ? 'fill-border'
                            : index % 2
                              ? 'fill-popover'
                              : 'fill-card',
                      )}
                    />
                    <text
                      x={x}
                      y={y}
                      transform={`rotate(${turn} ${x} ${y})`}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      fontWeight="700"
                      fontSize={Math.min(20, Math.max(12, 20 - ((count - 5) * 8) / 15))}
                      className={value > 1 ? 'fill-background' : 'fill-foreground'}
                    >
                      ×{chipsText(multiplier)}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>
          <svg
            aria-hidden="true"
            viewBox="0 0 300 300"
            className="pointer-events-none absolute inset-0 size-full"
          >
            <path
              d="M135 2 L165 2 L150 28 Z"
              strokeWidth="2"
              strokeLinejoin="round"
              className="fill-foreground stroke-background"
            />
            <circle cx="150" cy="150" r="24" className="fill-card stroke-gold" strokeWidth="2" />
            <path
              d="M138 158 L141 143 L147 149 L150 139 L153 149 L159 143 L162 158 Z"
              className="fill-gold"
            />
          </svg>
        </div>
      </RevealStage>

      {!table.open && <Notice title={t('closed')} />}

      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void play();
        }}
      >
        {tables.length > 1 && (
          <ChoiceGroup legend={t('tables')}>
            {tables.map((candidate) => (
              <Radio
                key={candidate.table_id}
                name="wheel-table"
                checked={candidate.table_id === table.table_id}
                onChange={() => {
                  setChosen(candidate.table_id);
                  setRotation(0);
                  setSpinFrom(0);
                }}
                label={t('tableOption', {
                  // Isolated left to right, so the list keeps its order inside an Arabic sentence.
                  segments: `\u2066${candidate.segments.map((m) => `×${chipsText(m)}`).join(', ')}\u2069`,
                  chance: chipsText(candidate.win_chance),
                })}
              />
            ))}
          </ChoiceGroup>
        )}

        <BetField
          label={t('bet')}
          hint={(real ? g : t)('betHint', { min: chipsText(table.min_bet) })}
          value={bet}
          min={table.min_bet}
          last={round?.bet ?? recent[0]?.bet ?? null}
          disabled={reveal.running}
          onChange={setBet}
          error={betError ? (real ? g : t)(`betErrors.${betError}`) : undefined}
        />

        <div className="flex flex-col gap-2 rounded-xl bg-muted p-4" data-testid="wheel-preview">
          <p className="text-sm text-muted-foreground">
            {t('segments', { count: table.segments.length })}
          </p>
          <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {table.segments.map((multiplier, index) => (
              <li key={index} className="flex min-w-0 flex-col rounded-lg bg-card px-3 py-2">
                <span className="font-semibold">
                  <bdi dir="ltr" className="tabular-nums">
                    ×{chipsText(multiplier)}
                  </bdi>
                </span>
                <span className="text-sm wrap-anywhere text-muted-foreground">
                  <bdi dir="ltr" className="tabular-nums">
                    {payouts?.[index] !== undefined ? chipsText(payouts[index]) : '—'}
                  </bdi>
                </span>
              </li>
            ))}
          </ol>
          <p className="text-sm text-muted-foreground">{t('winRule')}</p>
        </div>

        {safety.ui}
        {problem && (
          <Notice
            kind="error"
            title={real ? g(`errors.${problem as 'error'}`) : t(`errors.${problem as 'error'}`)}
          />
        )}

        <Button type="submit" size="large" busy={busy} disabled={!ready || reveal.running}>
          {t('spin')}
        </Button>
      </form>

      {/* The verdict is announced once the reveal is over, never the counting numbers. */}
      <div aria-live="polite" data-testid="wheel-result">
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
              <bdi dir="ltr" className="tabular-nums" data-testid="wheel-payout">
                {chipsText(round.payout)}
              </bdi>
            </p>
            <p>
              {real ? g('balanceNow') : t('chipsNow')}:{' '}
              <bdi dir="ltr" className="tabular-nums" data-testid="wheel-chips">
                {chipsText(round.chips)}
              </bdi>
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
