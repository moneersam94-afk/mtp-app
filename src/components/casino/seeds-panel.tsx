'use client';

import { ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { CodeField } from '@/components/ui/field';
import { Link, useRouter } from '@/i18n/navigation';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { casinoBase, type Space } from './space';

export type ActiveSeed = { server_seed_hash: string; client_seed: string; next_nonce: number };

/**
 * The player's seed pair for the demo: the hash of the hidden server seed, their own client
 * seed and the next round number. Changing the client seed reveals the old server seed, so
 * every round of that pair can be checked.
 */
export function SeedsPanel({
  active,
  space = 'demo',
}: {
  active: ActiveSeed | null;
  space?: Space;
}) {
  const t = useTranslations('casino.seeds');
  const router = useRouter();
  const [clientSeed, setClientSeed] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [revealed, setRevealed] = useState<string | null>(null);
  const valid = clientSeed.length >= 1 && clientSeed.length <= 64;

  async function rotate() {
    if (busy || !valid) return;
    setBusy(true);
    setError(false);
    const { data, error: failed } = await supabaseBrowser().rpc('rotate_my_casino_seed', {
      p_space: space,
      p_client_seed: clientSeed,
    });
    setBusy(false);
    if (failed || !data?.[0]) {
      setError(true);
      return;
    }
    setRevealed(data[0].revealed_server_seed);
    setClientSeed('');
    router.refresh();
  }

  return (
    <section
      aria-labelledby="seeds-title"
      className="flex flex-col gap-3 rounded-2xl bg-card p-4 sm:p-5"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-gold"
        >
          <ShieldCheck className="size-5" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="seeds-title" className="text-lg font-semibold">
            {t('title')}
          </h2>
          <p className="text-muted-foreground">{t('intro')}</p>
        </div>
      </div>

      {active ? (
        <dl className="flex flex-col gap-2">
          <div className="flex min-w-0 flex-col">
            <dt className="text-sm text-muted-foreground">{t('hash')}</dt>
            <dd className="font-mono text-sm wrap-anywhere">
              <bdi dir="ltr" data-testid="seed-hash">
                {active.server_seed_hash}
              </bdi>
            </dd>
          </div>
          <div className="flex min-w-0 flex-col">
            <dt className="text-sm text-muted-foreground">{t('clientSeed')}</dt>
            <dd className="font-mono text-sm wrap-anywhere">
              <bdi dir="ltr" data-testid="seed-client">
                {active.client_seed}
              </bdi>
            </dd>
          </div>
          <div className="flex min-w-0 flex-col">
            <dt className="text-sm text-muted-foreground">{t('nextNonce')}</dt>
            <dd>
              <bdi dir="ltr" className="tabular-nums" data-testid="seed-nonce">
                {active.next_nonce}
              </bdi>
            </dd>
          </div>
        </dl>
      ) : (
        <p className="text-muted-foreground">{t('none')}</p>
      )}

      {active && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void rotate();
          }}
        >
          <CodeField
            label={t('newClientSeed')}
            hint={t('newClientSeedHint')}
            maxLength={64}
            value={clientSeed}
            onChange={(event) => setClientSeed(event.target.value)}
          />
          <Button
            type="submit"
            variant="secondary"
            busy={busy}
            disabled={!valid}
            className="self-start"
          >
            {t('change')}
          </Button>
        </form>
      )}

      {error && <Notice kind="error" title={t('error')} />}
      {revealed && (
        <div data-testid="seed-revealed" className="flex flex-col gap-2 rounded-xl bg-muted p-4">
          <p className="font-semibold">{t('revealedTitle')}</p>
          <p className="font-mono text-sm wrap-anywhere">
            <bdi dir="ltr">{revealed}</bdi>
          </p>
          <p className="text-sm text-muted-foreground">{t('revealedText')}</p>
          <Link
            href={`${casinoBase(space)}/verify`}
            className="font-semibold underline underline-offset-4"
          >
            {t('toVerify')}
          </Link>
        </div>
      )}
    </section>
  );
}
