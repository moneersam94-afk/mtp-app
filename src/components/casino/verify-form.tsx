'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { ChoiceGroup, CodeField, Radio } from '@/components/ui/field';
import { draw, rollResult, sha256Hex } from '@/lib/casino/fair';
import { hundredthsText, toHundredths } from '@/lib/casino/roll';

/** What the database recorded for the round, when the page was opened from one. */
export type RecordedRound = { hash: string; result: number; won: boolean };

type Checked = { hash: string; result: number; won: boolean };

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
    serverSeed: string;
    clientSeed: string;
    nonce: string;
    over: boolean;
    threshold: string;
  };
  recorded: RecordedRound | null;
}) {
  const t = useTranslations('casino.verify');
  const [serverSeed, setServerSeed] = useState(initial.serverSeed);
  const [clientSeed, setClientSeed] = useState(initial.clientSeed);
  const [nonce, setNonce] = useState(initial.nonce);
  const [over, setOver] = useState(initial.over);
  const [threshold, setThreshold] = useState(initial.threshold);
  const [checked, setChecked] = useState<Checked | null>(null);

  const thresholdHundredths = toHundredths(threshold);
  const valid =
    serverSeed !== '' &&
    clientSeed !== '' &&
    /^\d{1,15}$/.test(nonce) &&
    thresholdHundredths !== null &&
    thresholdHundredths >= 1 &&
    thresholdHundredths <= 9998;

  async function check() {
    if (!valid || thresholdHundredths === null) return;
    const result = rollResult(await draw(serverSeed, clientSeed, BigInt(nonce)));
    setChecked({
      hash: await sha256Hex(serverSeed),
      result,
      won: over ? result > thresholdHundredths : result < thresholdHundredths,
    });
  }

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
      <Button type="submit" disabled={!valid} className="self-start">
        {t('check')}
      </Button>

      <div aria-live="polite" data-testid="verify-result" className="flex flex-col gap-3">
        {checked && (
          <>
            <dl className="flex flex-col gap-3 rounded-xl bg-muted p-4">
              <Line label={t('hashComputed')} value={checked.hash} mono />
              {recorded && <Line label={t('hashRecorded')} value={recorded.hash} mono />}
              <Line label={t('resultComputed')} value={hundredthsText(checked.result)} />
              <Line label={t('winComputed')} value={checked.won ? t('won') : t('lost')} />
              {recorded && (
                <Line
                  label={t('resultRecorded')}
                  value={`${hundredthsText(recorded.result)} � ${recorded.won ? t('won') : t('lost')}`}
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
                  ok={checked.result === recorded.result && checked.won === recorded.won}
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
      <dd
        dir="ltr"
        className={mono ? 'font-mono text-sm wrap-anywhere' : 'font-semibold wrap-anywhere'}
      >
        {value}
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
