'use client';

import { useState } from 'react';

import { SelectField, TextField } from '@/components/ui/field';
import type { HistoryPeriod } from '@/lib/wallet/history';

/**
 * The period of the wallet history: a named one, or two days of the user's choice, whose
 * fields appear only when "custom" is picked. Before the page runs, picking "custom" and
 * applying shows them.
 */
export function HistoryPeriodField({
  period,
  from,
  to,
  labels,
  options,
}: {
  period: HistoryPeriod | null;
  from: string | null;
  to: string | null;
  labels: { period: string; all: string; from: string; to: string };
  options: readonly { value: HistoryPeriod; label: string }[];
}) {
  const [chosen, setChosen] = useState(period ?? '');

  return (
    <>
      <SelectField
        label={labels.period}
        name="period"
        value={chosen}
        onChange={(event) => setChosen(event.target.value)}
        data-testid="history-period"
      >
        <option value="">{labels.all}</option>
        {options.map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </SelectField>
      {chosen === 'custom' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TextField
            label={labels.from}
            name="from"
            type="date"
            dir="ltr"
            className="min-w-0"
            defaultValue={from ?? ''}
          />
          <TextField
            label={labels.to}
            name="to"
            type="date"
            dir="ltr"
            className="min-w-0"
            defaultValue={to ?? ''}
          />
        </div>
      )}
    </>
  );
}
