import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

import { Amount, ProfitLoss } from '@/components/ui/amount';
import { buttonStyles } from '@/components/ui/button-styles';
import { Link } from '@/i18n/navigation';
import { parseUsdt } from '@/lib/money';
import { TradingDecimal as PriceDecimal } from '@/lib/money/trading';
import { cn } from '@/lib/utils';

export function BookDetail({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted-foreground">{term}</dt>
      <dd className="font-semibold wrap-anywhere">{children}</dd>
    </div>
  );
}

export function BookPrice({ value }: { value: string | null }) {
  const t = useTranslations('trading.house.book');
  return value === null ? (
    t('none')
  ) : (
    <bdi dir="ltr" className="tabular-nums">
      {new PriceDecimal(value).toFixed()}
    </bdi>
  );
}

export function BookMoney({ value, signed = false }: { value: string; signed?: boolean }) {
  return (
    <span>
      {signed ? <ProfitLoss value={parseUsdt(value)} /> : <Amount value={parseUsdt(value)} />} USDT
    </span>
  );
}

export function TradeSide({ side }: { side: 'buy' | 'sell' }) {
  const t = useTranslations('trading.house.book');
  return (
    <span className={cn('text-sm font-semibold', side === 'buy' ? 'text-profit' : 'text-loss')}>
      {t(side)}
    </span>
  );
}

export function DisputeLink({ position }: { position: number }) {
  const t = useTranslations('trading.house.book');
  return (
    <Link
      href={{
        pathname: '/account/support/new',
        query: { category: 'house_trade_dispute', position: String(position) },
      }}
      className={buttonStyles({ variant: 'plain' })}
    >
      {t('dispute')}
    </Link>
  );
}
