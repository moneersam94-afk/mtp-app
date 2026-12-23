'use client';

import { CircleDot } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { ChoiceGroup, CodeField, Radio } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import { betProblem, chipsText } from '@/lib/casino/roll';
import { wheelPayouts, type WheelTable } from '@/lib/casino/rise-wheel';
import { realHint } from '@/lib/casino/real';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { cn } from '@/lib/utils';

import { useSafetyHints } from './safety-hints';
import type { Space } from './space';

type Round = { multiplier: string; won: boolean; payout: string; chips: string };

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
  space = 'demo',
}: {
  tables: WheelTable[];
  chips: string;
  space?: Space;
}) {
  const t = useTranslations('casino.wheel');
  const g = useTranslations('casino.real.game');
  const real = space === 'real';
  const router = useRouter();
  const safety = useSafetyHints(space);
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

  const betError = bet === '' ? null : betProblem(bet, table, chips);
  const ready = table.open && bet !== '' && betError === null;
  const payouts = bet !== '' && betError === null ? wheelPayouts(table.segments, bet) : null;

  async function play() {
    if (busy || !ready || !table) return;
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
    setRound({
      multiplier: played.multiplier,
      won: played.won,
      payout: played.payout,
      chips: 'balance' in played ? played.balance : played.chips,
    });
    router.refresh();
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
      </div>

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
                onChange={() => setChosen(candidate.table_id)}
                label={t('tableOption', {
                  // Isolated left to right, so the list keeps its order inside an Arabic sentence.
                  segments: `\u2066${candidate.segments.map((m) => `×${chipsText(m)}`).join(', ')}\u2069`,
                  chance: chipsText(candidate.win_chance),
                })}
              />
            ))}
          </ChoiceGroup>
        )}

        <CodeField
          label={t('bet')}
          hint={(real ? g : t)('betHint', { min: chipsText(table.min_bet) })}
          inputMode="decimal"
          value={bet}
          onChange={(event) => setBet(event.target.value.trim())}
          {...(betError && { error: (real ? g : t)(`betErrors.${betError}`) })}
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

        <Button type="submit" size="large" busy={busy} disabled={!ready}>
          {t('spin')}
        </Button>
      </form>

      {/* Announced when the round arrives. With reduced motion it simply appears. */}
      <div aria-live="polite" data-testid="wheel-result">
        {round && (
          <div
            data-won={round.won}
            className="flex flex-col gap-2 rounded-xl bg-muted p-4 motion-safe:animate-fade-in"
          >
            <p className="text-sm text-muted-foreground">{t('result')}</p>
            <p className="amount-hero font-semibold">
              <bdi dir="ltr" className="tabular-nums" data-testid="wheel-multiplier">
                ×{chipsText(round.multiplier)}
              </bdi>
            </p>
            <p className={cn('font-semibold', round.won ? 'text-profit' : 'text-loss')}>
              {round.won ? t('won') : t('lost')}
            </p>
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
