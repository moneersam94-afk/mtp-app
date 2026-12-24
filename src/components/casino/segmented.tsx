'use client';

import type { ReactNode } from 'react';

/** A short choice of two or three, side by side: real radios, so keys and screen readers work. */
export function Segmented<T extends string>({
  legend,
  name,
  options,
  value,
  disabled,
  onChange,
}: {
  legend: string;
  name: string;
  options: { value: T; label: ReactNode }[];
  value: T;
  disabled?: boolean;
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">{legend}</legend>
      <div className="grid auto-cols-fr grid-flow-col gap-1 rounded-xl bg-muted p-1">
        {options.map((option) => (
          <label
            key={option.value}
            className="flex min-h-11 pressable cursor-pointer items-center justify-center rounded-lg px-3 font-semibold text-muted-foreground has-checked:bg-card has-checked:text-foreground has-focus-visible:ring-2 has-focus-visible:ring-gold has-disabled:opacity-50"
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={option.value === value}
              disabled={disabled}
              onChange={() => onChange(option.value)}
              className="sr-only"
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
