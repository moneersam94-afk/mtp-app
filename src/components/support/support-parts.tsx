import { ChevronLeft } from 'lucide-react';

import { Link } from '@/i18n/navigation';
import type { SupportStatus } from '@/lib/support';
import { cn } from '@/lib/utils';

/** A ticket's state in a few words. "Waiting for you" is the one that asks for attention. */
export function StatusBadge({ status, label }: { status: SupportStatus; label: string }) {
  return (
    <span
      data-testid="ticket-status"
      data-status={status}
      className={cn(
        'inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-sm font-semibold',
        status === 'waiting_you' && 'bg-tint text-on-tint',
        status === 'waiting_us' && 'bg-primary/10 text-primary',
        status === 'closed' && 'bg-muted text-muted-foreground',
      )}
    >
      {label}
    </span>
  );
}

/** A screen's title under the way back to the support screen. */
export function SupportHeader({
  back,
  title,
  intro,
  children,
}: {
  back: string;
  title: string;
  intro?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <Link
        href="/account/support"
        className="-ms-2 inline-flex min-h-touch items-center gap-1 self-start rounded-full ps-1 pe-3 font-semibold text-primary"
      >
        <ChevronLeft aria-hidden="true" className="size-5 ltr:rotate-180" />
        {back}
      </Link>
      <h1 className="text-2xl font-semibold wrap-anywhere">{title}</h1>
      {intro && <p className="text-muted-foreground">{intro}</p>}
      {children}
    </div>
  );
}
