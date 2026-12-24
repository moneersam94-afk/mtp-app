'use client';

import { Minus, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

import { CodeField } from '@/components/ui/field';
import { stepBet } from '@/lib/casino/steps';
import { cn } from '@/lib/utils';

const stepButton =
  'mt-7 inline-flex size-12 shrink-0 pressable items-center justify-center rounded-xl border bg-card disabled:opacity-50';

/** The bet field with a step down and up (the minimum bet). */
export function BetField({
  label,
  error,
  value,
  min,
  disabled,
  onChange,
}: {
  label: string;
  error?: string | undefined;
  value: string;
  min: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const t = useTranslations('casino.play');
  return (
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
