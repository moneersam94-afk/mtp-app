'use client';

import { ChevronDown } from 'lucide-react';
import { useId, useState } from 'react';

import { cn } from '@/lib/utils';

type Row = { id: string; title: string; text: string };

/**
 * Rows that open on tap, one at a time. Each row is a real button with its state in
 * aria-expanded; gold marks only the open row.
 */
export function Rows({ rows }: { rows: readonly Row[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const base = useId();

  return (
    <ul className="flex flex-col gap-3">
      {rows.map((row) => {
        const isOpen = open === row.id;
        const panel = `${base}-${row.id}`;
        return (
          <li
            key={row.id}
            className={cn(
              'rounded-2xl border bg-card',
              isOpen ? 'border-gold' : 'border-foreground/12',
            )}
          >
            <h3>
              <button
                type="button"
                id={`${panel}-button`}
                aria-expanded={isOpen}
                aria-controls={panel}
                onClick={() => setOpen(isOpen ? null : row.id)}
                className="flex min-h-touch w-full items-center justify-between gap-4 rounded-2xl px-5 py-3 text-start text-base font-semibold"
              >
                {row.title}
                <ChevronDown
                  aria-hidden="true"
                  className={cn(
                    'size-5 shrink-0 motion-safe:transition-transform',
                    isOpen ? 'rotate-180 text-gold' : 'text-muted-foreground',
                  )}
                />
              </button>
            </h3>
            <div id={panel} role="region" aria-labelledby={`${panel}-button`} hidden={!isOpen}>
              <p className="px-5 pb-4 text-base text-pretty text-muted-foreground">{row.text}</p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
