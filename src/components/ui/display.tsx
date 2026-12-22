import { CircleAlert, Info, type LucideIcon } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';

import { cn } from '@/lib/utils';

import { ScrollRegion } from './scroll-region';

/** Filled with the space color. Use it for the space itself, not as decoration. */
export function SpaceBadge({ className, ...props }: ComponentProps<'span'>) {
  return (
    <span
      {...props}
      className={cn('rounded-sm bg-tint px-2 py-1 text-sm font-semibold text-on-tint', className)}
    />
  );
}

/** A short status, for example "under review". */
export function Tag({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex max-w-full rounded-sm bg-muted px-2 py-0.5 text-sm wrap-anywhere text-foreground">
      {children}
    </span>
  );
}

/** Information next to what it describes. An error says what to do about it. */
export function Notice({
  kind = 'info',
  title,
  children,
}: {
  kind?: 'info' | 'error';
  title: string;
  children?: ReactNode;
}) {
  const Icon = kind === 'error' ? CircleAlert : Info;
  return (
    <div role={kind === 'error' ? 'alert' : 'status'} className="flex gap-3 rounded-xl bg-card p-4">
      <Icon
        aria-hidden="true"
        className={cn('mt-1 size-5 shrink-0', kind === 'error' && 'text-destructive')}
      />
      <div className="min-w-0 wrap-anywhere">
        <p className="font-semibold">{title}</p>
        {children && <div className="text-muted-foreground">{children}</div>}
      </div>
    </div>
  );
}

/** An empty screen always offers the next step (writing 12). */
export function EmptyState({
  icon: Icon,
  title,
  text,
  action,
}: {
  icon: LucideIcon;
  title: string;
  text: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-xl bg-card p-5">
      <Icon aria-hidden="true" className="size-8 text-muted-foreground" />
      <p className="text-lg font-semibold">{title}</p>
      <p className="text-muted-foreground">{text}</p>
      {/* At 320 px with text at 200%, one long word of the action may be wider than the card. */}
      {action && <div className="max-w-full wrap-anywhere">{action}</div>}
    </div>
  );
}

export function Disclosure({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details className="group">
      <summary className="flex min-h-13 cursor-pointer list-none items-center justify-between gap-3">
        <span>{summary}</span>
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="size-5 shrink-0 fill-none stroke-current stroke-2 text-muted-foreground group-open:rotate-180"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>
      <div className="pb-4 text-muted-foreground">{children}</div>
    </details>
  );
}

export function Progress({
  label,
  value,
  max,
  text,
}: {
  label: string;
  value: number;
  max: number;
  text: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap justify-between gap-x-4">
        <span>{label}</span>
        <span className="text-muted-foreground tabular-nums">{text}</span>
      </div>
      <progress
        aria-label={label}
        value={value}
        max={max}
        className="h-2 w-full appearance-none overflow-hidden rounded-full bg-muted [&::-moz-progress-bar]:bg-tint [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-tint"
      >
        {text}
      </progress>
    </div>
  );
}

/** Holds the place of content that is loading. Announced once, by its container. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn('h-5 rounded-sm bg-muted', className)} />;
}

/** Wide data scrolls inside its own box, which the keyboard can reach while it scrolls. */
export function DataTable({
  caption,
  columns,
  rows,
}: {
  caption: string;
  columns: readonly { key: string; label: string; numeric?: boolean; date?: boolean }[];
  rows: readonly { id: string; cells: Readonly<Record<string, ReactNode>> }[];
}) {
  return (
    <ScrollRegion
      label={caption}
      // "relative" keeps hidden screen-reader text inside the scrolling box.
      className="relative overflow-x-auto rounded-xl bg-card px-4"
    >
      <table className="w-full border-collapse">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map(({ key, label, numeric }) => (
              <th
                key={key}
                scope="col"
                className={cn(
                  'px-2 py-3 text-sm font-semibold text-muted-foreground',
                  numeric ? 'text-end' : 'text-start',
                )}
              >
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ id, cells }) => (
            <tr key={id} className="border-t">
              {columns.map(({ key, numeric, date }) => (
                <td
                  key={key}
                  className={cn(
                    'px-2 py-3',
                    numeric ? 'text-end' : 'text-start',
                    (numeric || date) && 'whitespace-nowrap',
                  )}
                >
                  {cells[key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollRegion>
  );
}
