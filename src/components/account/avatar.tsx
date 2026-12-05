import Image from 'next/image';

import { initialOf } from '@/lib/username';
import { cn } from '@/lib/utils';

/** Header, list row, profile page. */
const SIZES = {
  sm: { px: 24, className: 'size-6 text-xs' },
  md: { px: 32, className: 'size-8 text-sm' },
  lg: { px: 96, className: 'size-24 text-2xl' },
} as const;

/**
 * The account's picture, or the first letter of its name when it has none. Decorative by
 * default: the link or heading next to it says whose it is.
 */
export function Avatar({
  username,
  url,
  size,
  alt = '',
  className,
}: {
  username: string | null;
  url: string | null;
  size: keyof typeof SIZES;
  alt?: string;
  className?: string;
}) {
  const { px, className: box } = SIZES[size];
  if (url) {
    return (
      <Image
        src={url}
        alt={alt}
        width={px}
        height={px}
        // Already cut and sized when uploaded; the public bucket serves it as it is.
        unoptimized
        className={cn('shrink-0 rounded-full bg-muted object-cover', box, className)}
        data-testid="avatar-image"
      />
    );
  }
  return (
    <span
      aria-hidden={alt ? undefined : true}
      {...(alt && { role: 'img', 'aria-label': alt })}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full bg-muted font-semibold text-foreground',
        box,
        className,
      )}
      data-testid="avatar-initial"
    >
      {initialOf(username)}
    </span>
  );
}
