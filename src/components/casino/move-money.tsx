'use client';

import { ArrowDownToLine, ArrowUpFromLine } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { CodeField } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import { isMoneyAmount, realHint } from '@/lib/casino/real';
import { supabaseBrowser } from '@/lib/supabase/browser';

type Direction = 'in' | 'out';

function MoveForm({ direction }: { direction: Direction }) {
  const t = useTranslations('casino.real.move');
  const errors = useTranslations('casino.real.errors');
  const router = useRouter();
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  // One request id per amount: a retry of a transfer that may have gone through moves once.
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const shown = amount.trim();
  const invalid = shown !== '' && !isMoneyAmount(shown);

  async function move() {
    if (busy || shown === '' || invalid) return;
    setBusy(true);
    setProblem(null);
    setDone(false);
    if (attempt.current?.key !== shown) attempt.current = { key: shown, id: crypto.randomUUID() };
    const args = { p_amount: shown, p_request_id: attempt.current.id };
    const client = supabaseBrowser();
    const { error } = await (direction === 'in'
      ? client.rpc('transfer_to_casino', args)
      : client.rpc('transfer_from_casino', args));
    setBusy(false);
    if (error) {
      const hint = error.hint === 'locked' ? 'locked' : realHint(error.hint);
      setProblem(hint ?? 'error');
      // The page shows a break, a closure or a new blocker.
      if (hint === 'locked' || hint === 'casino_closed' || hint === 'not_eligible')
        router.refresh();
      return;
    }
    attempt.current = null;
    setAmount('');
    setDone(true);
    router.refresh();
  }

  const Icon = direction === 'in' ? ArrowDownToLine : ArrowUpFromLine;
  return (
    <form
      data-testid={`casino-move-${direction}`}
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void move();
      }}
    >
      <CodeField
        label={t(`${direction}.label`)}
        hint={t(`${direction}.hint`)}
        inputMode="decimal"
        value={amount}
        onChange={(event) => setAmount(event.target.value)}
        {...(invalid && { error: t('amountError') })}
      />
      {problem && <Notice kind="error" title={errors(problem as 'error')} />}
      {done && <Notice title={t('done')} />}
      <Button
        type="submit"
        variant={direction === 'in' ? 'primary' : 'secondary'}
        busy={busy}
        disabled={shown === '' || invalid}
        className="self-start"
      >
        <Icon aria-hidden="true" className="size-5 shrink-0 rtl:-scale-x-100" />
        {t(`${direction}.button`)}
      </Button>
    </form>
  );
}

/** Moving money between the wallet and the casino balance. Moving out is offered whenever asked for. */
export function MoveMoney({ canMoveIn, canMoveOut }: { canMoveIn: boolean; canMoveOut: boolean }) {
  const t = useTranslations('casino.real.move');
  return (
    <section
      aria-labelledby="casino-move-title"
      className="flex flex-col gap-4 rounded-2xl bg-card p-4 sm:p-5"
    >
      <h2 id="casino-move-title" className="text-lg font-semibold">
        {t('title')}
      </h2>
      <p className="text-muted-foreground">{t('intro')}</p>
      {canMoveIn && <MoveForm direction="in" />}
      {canMoveOut && <MoveForm direction="out" />}
    </section>
  );
}
