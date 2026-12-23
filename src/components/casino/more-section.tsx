import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';

/** Fair play and the history, folded under the game so the game comes first. One tap opens it. */
export function MoreSection({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details data-testid="casino-more" className="group">
      <summary className="flex min-h-13 pressable cursor-pointer list-none items-center justify-between gap-2 rounded-2xl bg-card px-4 font-semibold">
        {label}
        <ChevronDown
          aria-hidden="true"
          className="size-5 shrink-0 text-muted-foreground group-open:rotate-180"
        />
      </summary>
      <div className="mt-2 flex flex-col gap-4">{children}</div>
    </details>
  );
}
