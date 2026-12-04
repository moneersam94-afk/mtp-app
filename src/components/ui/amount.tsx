import { useTranslations } from 'next-intl';

import type { Usdt } from '@/lib/money';
import { formatUsdt } from '@/lib/money/format';
import { cn } from '@/lib/utils';

/** A balance or amount. Isolated left-to-right, so Arabic text never reorders its digits. */
export function Amount({
  value,
  size = 'text',
  precision = 'exact',
  className,
}: {
  value: Usdt;
  size?: 'text' | 'hero';
  /** "short" for balances and totals: two decimals, cut. */
  precision?: 'exact' | 'short';
  className?: string;
}) {
  const t = useTranslations('money');
  const { text, sign } = formatUsdt(value, precision);
  const shown = sign === 'negative' ? `−${text}` : text;

  if (size === 'text') {
    return (
      <bdi dir="ltr" className={cn('tabular-nums', className)}>
        {shown}
      </bdi>
    );
  }

  return (
    <p className={cn('flex flex-wrap items-baseline gap-x-2', className)}>
      <bdi
        dir="ltr"
        className={cn(
          'font-semibold wrap-anywhere tabular-nums',
          shown.length > 9 ? 'amount-hero-long' : 'amount-hero',
        )}
      >
        {shown}
      </bdi>
      <span className="text-base text-muted-foreground">{t('unit')}</span>
    </p>
  );
}

/**
 * A profit or a loss. The sign, the arrow and the spoken word carry the meaning; the color
 * only repeats it.
 */
export function ProfitLoss({ value }: { value: Usdt }) {
  const t = useTranslations('money');
  const { text, sign } = formatUsdt(value);

  if (sign === 'zero') return <bdi className="font-semibold tabular-nums">{text}</bdi>;

  const profit = sign === 'positive';
  return (
    <span
      className={cn(
        'relative inline-flex items-center gap-1 font-semibold',
        profit ? 'text-profit' : 'text-loss',
      )}
    >
      <span className="sr-only">{t(profit ? 'profit' : 'loss')}</span>
      <bdi dir="ltr" className="inline-flex items-center gap-1 tabular-nums">
        <svg aria-hidden="true" viewBox="0 0 10 10" className="size-3 fill-current">
          <path d={profit ? 'M5 1 9 8H1z' : 'M5 9 9 2H1z'} />
        </svg>
        {profit ? `+${text}` : `−${text}`}
      </bdi>
    </span>
  );
}
