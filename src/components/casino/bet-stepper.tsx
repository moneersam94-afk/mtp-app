'use client';

import { Minus, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

import { CodeField } from '@/components/ui/field';
import { chipsText } from '@/lib/casino/roll';
import { stepBet } from '@/lib/casino/steps';
import { TradingDecimal as D } from '@/lib/money/trading';
import { cn } from '@/lib/utils';

const stepButton =
  'mt-7 inline-flex size-12 shrink-0 pressable items-center justify-center rounded-xl border bg-card disabled:opacity-50';

/** The bet field with a step down and up (the minimum bet), and a way to refill the last bet. */
export function BetField({
  label,
  hint,
  error,
  value,
  min,
  last,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  error?: string | undefined;
  value: string;
  min: string;
  /** The bet of the previous round, if there is one. */
  last: string | null;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const t = useTranslations('casino.play');
  const sameAsLast = (() => {
    try {
      return last !== null && D(last).eq(D(value));
    } catch {
      return false;
    }
  })();
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start gap-2">
        <StepButton
          label={t('betLess')}
          disabled={disabled}
          onClick={() => onChange(stepBet(value, min, -1))}
        >
          <Minus aria-hidden="true" className="size-5" />
        </StepButton>
        <div className="min-w-0 flex-1">
          <CodeField
            label={label}
            hint={hint}
            inputMode="decimal"
            value={value}
            onChange={(event) => onChange(event.target.value.trim())}
            {...(error && { error })}
          />
        </div>
        <StepButton
          label={t('betMore')}
          disabled={disabled}
          onClick={() => onChange(stepBet(value, min, 1))}
        >
          <Plus aria-hidden="true" className="size-5" />
        </StepButton>
      </div>
      {last !== null && !sameAsLast && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange(D(last).toFixed())}
          className="inline-flex min-h-11 w-fit pressable items-center px-1 text-sm font-semibold underline underline-offset-4"
        >
          {t.rich('repeatBet', {
            bet: chipsText(last),
            n: (chunks) => (
              <bdi dir="ltr" className="tabular-nums">
                {chunks}
              </bdi>
            ),
          })}
        </button>
      )}
    </div>
  );
}

/** A − or + next to a field: 48px wide, so it is easy to hit. */
export function StepButton({
  label,
  children,
  disabled,
  onClick,
}: {
  label: string;
  children: ReactNode;
  disabled?: boolean | undefined;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(stepButton)}
    >
      {children}
    </button>
  );
}
