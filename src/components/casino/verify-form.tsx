'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { ChoiceGroup, CodeField, Radio } from '@/components/ui/field';
import {
  draw,
  riseStopHundredths,
  riseWins,
  rollResult,
  sha256Hex,
  wheelSegment,
} from '@/lib/casino/fair';
import { hundredthsText, toHundredths } from '@/lib/casino/roll';
import { TradingDecimal as D } from '@/lib/money/trading';

export type VerifyGame = 'roll' | 'rise' | 'wheel';

/**
 * What the database recorded for the round, when the page was opened from one. `key` is the
 * outcome as text: the result in hundredths (roll), the stop (rise) or the segment (wheel).
 */
export type RecordedRound = { hash: string; key: string; won: boolean };

type Checked = { hash: string; key: string; won: boolean };

/** A decimal with up to 6 decimals, the shape fair.ts accepts. */
const DECIMAL = /^(0|[1-9]\d*)(\.\d{1,6})?$/;

/** The segments typed in as "2.375, 0, 2.375", or null when they are not a wheel. */
function parseSegments(text: string): string[] | null {
  const parts = text.split(',').map((part) => part.trim());
  return parts.length >= 2 && parts.every((part) => DECIMAL.test(part)) ? parts : null;
}

/**
 * Checks a round in the player's own browser, with the same formulas the database uses
 * (src/lib/casino/fair.ts): the hash of the server seed, then the result from the seeds.
 * It also works with seeds typed in by hand.
 */
export function VerifyForm({
  initial,
  recorded,
}: {
  initial: {
    game: VerifyGame;
    serverSeed: string;
    clientSeed: string;
    nonce: string;
    over: boolean;
    threshold: string;
    target: string;
    edge: string;
    segments: string;
  };
  recorded: RecordedRound | null;
}) {
  const t = useTranslations('casino.verify');
  const [serverSeed, setServerSeed] = useState(initial.serverSeed);
  const [clientSeed, setClientSeed] = useState(initial.clientSeed);
  const [nonce, setNonce] = useState(initial.nonce);
  const [over, setOver] = useState(initial.over);
  const [threshold, setThreshold] = useState(initial.threshold);
  const [game, setGame] = useState(initial.game);
  const [target, setTarget] = useState(initial.target);
  const [edge, setEdge] = useState(initial.edge);
  const [segments, setSegments] = useState(initial.segments);
  const [checked, setChecked] = useState<Checked | null>(null);

  const thresholdHundredths = toHundredths(threshold);
  const wheel = parseSegments(segments);
  const gameValid =
    game === 'roll'
      ? thresholdHundredths !== null && thresholdHundredths >= 1 && thresholdHundredths <= 9998
      : game === 'rise'
        ? DECIMAL.test(target) && D(target).gt(1) && DECIMAL.test(edge) && D(edge).lt(100)
        : wheel !== null;
  const valid = serverSeed !== '' && clientSeed !== '' && /^\d{1,15}$/.test(nonce) && gameValid;

  async function check() {
    if (!valid) return;
    const drawn = await draw(serverSeed, clientSeed, BigInt(nonce));
    const hash = await sha256Hex(serverSeed);
    if (game === 'roll' && thresholdHundredths !== null) {
      const result = rollResult(drawn);
      const won = over ? result > thresholdHundredths : result < thresholdHundredths;
      setChecked({ hash, key: String(result), won });
    } else if (game === 'rise') {
      const stop = riseStopHundredths(drawn, edge);
      setChecked({
        hash,
        key: `${stop / 100n}.${String(stop % 100n).padStart(2, '0')}`,
        won: riseWins(drawn, edge, target),
      });
    } else if (wheel) {
      const segment = wheelSegment(drawn, wheel.length);
      setChecked({ hash, key: String(segment), won: D(wheel[segment] ?? '0').gt(1) });
    }
  }

  /** The outcome as the player reads it. */
  const shown = (key: string) =>
    game === 'roll'
      ? hundredthsText(Number(key))
      : game === 'rise'
        ? `×${key}`
        : t('segmentShown', { number: Number(key) + 1 });

  // Any edit makes the last answer stale.
  const edit = (set: (value: string) => void) => (event: { target: { value: string } }) => {
    set(event.target.value);
    setChecked(null);
  };

  return (
    <form
      className="flex flex-col gap-4 rounded-2xl bg-card p-4 sm:p-5"
      onSubmit={(event) => {
        event.preventDefault();
        void check();
      }}
    >
      <CodeField label={t('serverSeed')} value={serverSeed} onChange={edit(setServerSeed)} />
      <CodeField label={t('clientSeed')} value={clientSeed} onChange={edit(setClientSeed)} />
      <CodeField label={t('nonce')} inputMode="numeric" value={nonce} onChange={edit(setNonce)} />
      <ChoiceGroup legend={t('game')}>
        {(['roll', 'rise', 'wheel'] as const).map((key) => (
          <Radio
            key={key}
            name="verify-game"
            label={t(`games.${key}`)}
            checked={game === key}
            onChange={() => {
              setGame(key);
              setChecked(null);
            }}
          />
        ))}
      </ChoiceGroup>
      {game === 'roll' && (
        <>
          <ChoiceGroup legend={t('side')}>
            <Radio
              name="verify-side"
              label={t('under')}
              checked={!over}
              onChange={() => {
                setOver(false);
                setChecked(null);
              }}
            />
            <Radio
              name="verify-side"
              label={t('over')}
              checked={over}
              onChange={() => {
                setOver(true);
                setChecked(null);
              }}
            />
          </ChoiceGroup>
          <CodeField
            label={t('threshold')}
            hint={t('thresholdHint')}
            inputMode="decimal"
            value={threshold}
            onChange={edit(setThreshold)}
          />
        </>
      )}
      {game === 'rise' && (
        <>
          <CodeField
            label={t('target')}
            inputMode="decimal"
            value={target}
            onChange={edit(setTarget)}
          />
          <CodeField
            label={t('edge')}
            hint={t('edgeHint')}
            inputMode="decimal"
            value={edge}
            onChange={edit(setEdge)}
          />
        </>
      )}
      {game === 'wheel' && (
        <CodeField
          label={t('segments')}
          hint={t('segmentsHint')}
          value={segments}
          onChange={edit(setSegments)}
        />
      )}
      <Button type="submit" disabled={!valid} className="self-start">
        {t('check')}
      </Button>

      <div aria-live="polite" data-testid="verify-result" className="flex flex-col gap-3">
        {checked && (
          <>
            <dl className="flex flex-col gap-3 rounded-xl bg-muted p-4">
              <Line label={t('hashComputed')} value={checked.hash} mono />
              {recorded && <Line label={t('hashRecorded')} value={recorded.hash} mono />}
              <Line label={t('resultComputed')} value={shown(checked.key)} />
              <Line label={t('winComputed')} value={checked.won ? t('won') : t('lost')} />
              {recorded && (
                <Line
                  label={t('resultRecorded')}
                  value={`${shown(recorded.key)} · ${recorded.won ? t('won') : t('lost')}`}
                />
              )}
            </dl>
            {recorded && (
              <>
                <Verdict
                  ok={checked.hash === recorded.hash}
                  yes={t('hashMatch')}
                  no={t('hashMismatch')}
                  testId="verify-hash"
                />
                <Verdict
                  ok={checked.key === recorded.key && checked.won === recorded.won}
                  yes={t('resultMatch')}
                  no={t('resultMismatch')}
                  testId="verify-match"
                />
              </>
            )}
          </>
        )}
      </div>
    </form>
  );
}

function Line({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className={mono ? 'font-mono text-sm wrap-anywhere' : 'font-semibold wrap-anywhere'}>
        {/* Hashes run left to right; a result such as "won · ×3.07" takes the page's direction. */}
        {mono ? <bdi dir="ltr">{value}</bdi> : <bdi>{value}</bdi>}
      </dd>
    </div>
  );
}

function Verdict({
  ok,
  yes,
  no,
  testId,
}: {
  ok: boolean;
  yes: string;
  no: string;
  testId: string;
}) {
  return (
    <div data-testid={testId} data-ok={ok}>
      <Notice kind={ok ? 'info' : 'error'} title={ok ? yes : no} />
    </div>
  );
}
