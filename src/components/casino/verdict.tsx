'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

import { chipsText } from '@/lib/casino/roll';
import { TradingDecimal as D } from '@/lib/money/trading';
import { cn } from '@/lib/utils';

const number = (chunks: ReactNode) => (
  <bdi dir="ltr" className="tabular-nums">
    {chunks}
  </bdi>
);

/**
 * What the round came to, said once the reveal is over. A win says what was won and the net;
 * a loss says what was lost; a wheel segment that gives back part of the bet is never a win.
 */
export function Verdict({ won, bet, payout }: { won: boolean; bet: string; payout: string }) {
  const t = useTranslations('casino.play');
  const returned = !won && D(payout).gt(0);
  return (
    <>
      <p className={cn('font-semibold', won ? 'text-profit' : returned ? '' : 'text-loss')}>
        {won
          ? t.rich('wonAmount', { amount: chipsText(payout), n: number })
          : returned
            ? t.rich('returned', { amount: chipsText(payout), n: number })
            : t.rich('lostAmount', { amount: chipsText(bet), n: number })}
      </p>
      {won && (
        <p className="text-profit">
          {t.rich('net', { amount: chipsText(D(payout).minus(bet).toFixed()), n: number })}
        </p>
      )}
    </>
  );
}
