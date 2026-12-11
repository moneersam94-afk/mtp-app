'use client';

import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

import { Amount } from '@/components/ui/amount';
import { parseUsdt, type Usdt } from '@/lib/money';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { cn } from '@/lib/utils';

import { demoTradingErrors, priceShown, type DemoTradingError } from './demo-types';

/** The small pieces the demo trading screens share (redesign steps 9b-1 and 9b-2). */

/** A plain decimal price, as the database accepts one. */
export const DECIMAL = /^(0|[1-9][0-9]{0,19})(\.[0-9]{1,10})?$/;

export const usdt = (value: string): Usdt | null => {
  try {
    return parseUsdt(value);
  } catch {
    return null;
  }
};

/** A USDT value from the database, as text; a dash when it does not parse. */
export function Money({ value }: { value: string }) {
  const amount = usdt(value);
  return amount ? <Amount value={amount} /> : <span>—</span>;
}

export const Price = ({ value }: { value: string | null }) => (
  <bdi dir="ltr" className="tabular-nums">
    {priceShown(value)}
  </bdi>
);

export function SideTag({ side }: { side: string }) {
  const t = useTranslations('trading.ticket');
  const buy = side === 'buy';
  const Icon = buy ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full bg-muted px-3 py-0.5 text-sm font-semibold',
        buy ? 'text-profit' : 'text-loss',
      )}
    >
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      {t(buy ? 'buy' : 'sell')}
    </span>
  );
}

export function Detail({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex flex-col">
      <dt className="text-sm text-muted-foreground">{term}</dt>
      <dd className="font-semibold">{children}</dd>
    </div>
  );
}

/** A database refusal, as one of the reasons the screen explains. */
export function refusalOf(refused: { hint?: string | null; code?: string }): DemoTradingError {
  const hint = refused.hint;
  if (hint && (demoTradingErrors as readonly string[]).includes(hint)) {
    return hint as DemoTradingError;
  }
  return refused.code === '22023' ? 'bad_input' : 'failed';
}

/**
 * Sends an order to the demo-trading Edge Function, which reads the price on the server.
 * Returns the price it used, or why it refused.
 */
export async function sendOrder(
  body: Record<string, unknown>,
): Promise<{ price: string } | { error: DemoTradingError }> {
  const { data, error } = await supabaseBrowser().functions.invoke('demo-trading', { body });
  if (!error) {
    const price = (data as { price?: unknown } | null)?.price;
    return { price: typeof price === 'string' ? price : '' };
  }
  const context = (error as { context?: unknown }).context;
  if (context instanceof Response) {
    const answer = (await context.json().catch(() => null)) as { error?: unknown } | null;
    const reason = answer?.error;
    if (typeof reason === 'string' && (demoTradingErrors as readonly string[]).includes(reason)) {
      return { error: reason as DemoTradingError };
    }
  }
  return { error: 'failed' };
}
