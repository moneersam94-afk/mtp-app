import type { ReactNode } from 'react';

/** A group of related rows on one surface. Never put one group inside another. */
export function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      {title && <h2 className="text-lg font-semibold">{title}</h2>}
      <div className="divide-y rounded-xl bg-card px-4">{children}</div>
    </section>
  );
}

/** A label and its value. They share a line when they fit, and stack when they do not. */
export function Row({
  label,
  note,
  children,
}: {
  label: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3">
      <div>
        <div>{label}</div>
        {note && <div className="text-sm text-muted-foreground">{note}</div>}
      </div>
      {/* A value too long for a line of its own (a long name at large text) wraps. */}
      <div className="min-w-0 wrap-anywhere">{children}</div>
    </div>
  );
}
