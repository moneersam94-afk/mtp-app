'use client';

import { ArrowDownRight, ArrowUpRight, Lock, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { CodeField } from '@/components/ui/field';
import type { Space } from '@/lib/navigation';
import { cn } from '@/lib/utils';

type Side = 'buy' | 'sell';

/**
 * The order ticket, laid out as it will work. Execution is not built (step 5b for real
 * money, step 9 for demo): the button stays disabled, and submitting sends nothing anywhere
 * and stores nothing.
 */
export function OrderTicket({ space }: { space: Space }) {
  const t = useTranslations('trading.ticket');
  const [side, setSide] = useState<Side>('buy');
  const [amount, setAmount] = useState('');
  const [leverage, setLeverage] = useState('');
  const [stopLoss, setStopLoss] = useState('');
  const [takeProfit, setTakeProfit] = useState('');
  const [showLevels, setShowLevels] = useState(false);
  const levelsShown = showLevels || stopLoss !== '' || takeProfit !== '';

  const sides = [
    { key: 'buy', Icon: ArrowUpRight, tone: 'text-profit' },
    { key: 'sell', Icon: ArrowDownRight, tone: 'text-loss' },
  ] as const;

  return (
    <section aria-labelledby="ticket-title" className="flex flex-col gap-3">
      <h2 id="ticket-title" className="text-lg font-semibold">
        {t('title')}
      </h2>
      <form
        className="flex flex-col gap-4 rounded-2xl bg-card p-4"
        noValidate
        onSubmit={(event: FormEvent) => event.preventDefault()}
      >
        <div role="group" aria-label={t('side')} className="flex flex-wrap rounded-xl bg-muted p-1">
          {sides.map(({ key, Icon, tone }) => (
            <button
              key={key}
              type="button"
              aria-pressed={side === key}
              onClick={() => setSide(key)}
              className={cn(
                'flex min-h-touch flex-auto pressable items-center justify-center gap-1.5 rounded-lg px-3 font-semibold',
                side === key
                  ? cn('bg-card shadow-floating', tone)
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Icon aria-hidden="true" className="size-5 shrink-0" />
              {t(key)}
            </button>
          ))}
        </div>
        <CodeField
          label={space === 'demo' ? t('amountDemo') : t('amount')}
          inputMode="decimal"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
        />
        <CodeField
          label={t('leverage')}
          hint={t('leverageHint')}
          inputMode="numeric"
          value={leverage}
          onChange={(event) => setLeverage(event.target.value)}
        />
        {levelsShown ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <CodeField
              label={t('stopLoss')}
              hint={t('optional')}
              inputMode="decimal"
              className="min-w-0"
              value={stopLoss}
              onChange={(event) => setStopLoss(event.target.value)}
            />
            <CodeField
              label={t('takeProfit')}
              hint={t('optional')}
              inputMode="decimal"
              className="min-w-0"
              value={takeProfit}
              onChange={(event) => setTakeProfit(event.target.value)}
            />
          </div>
        ) : (
          <Button
            variant="secondary"
            aria-expanded={false}
            className="max-w-full self-start"
            onClick={() => setShowLevels(true)}
          >
            <Plus aria-hidden="true" className="size-5 shrink-0" />
            {t('addLevels')}
          </Button>
        )}
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="submit"
              size="large"
              disabled
              className="grow basis-40"
              data-testid="ticket-submit"
            >
              <Lock aria-hidden="true" className="size-5 shrink-0" />
              {t(side === 'buy' ? 'submitBuy' : 'submitSell')}
            </Button>
          </div>
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span className="rounded-full bg-muted px-3 py-0.5 font-semibold text-primary">
              {t('soon')}
            </span>
            <span>{space === 'demo' ? t('lockedDemo') : t('lockedReal')}</span>
          </p>
        </div>
      </form>
    </section>
  );
}
