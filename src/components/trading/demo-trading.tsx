'use client';

import { ArrowDownRight, ArrowUpRight, Layers } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type FormEvent, type ReactNode } from 'react';

import { Amount, ProfitLoss } from '@/components/ui/amount';
import { Button } from '@/components/ui/button';
import { buttonStyles } from '@/components/ui/button-styles';
import { EmptyState, Notice } from '@/components/ui/display';
import { CodeField } from '@/components/ui/field';
import { Sheet } from '@/components/ui/overlay';
import { LocalTime } from '@/components/wallet/local-time';
import { Link, useRouter } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { assertUsdt, parseUsdt, type Usdt } from '@/lib/money';
import { screens } from '@/lib/navigation';
import { marketSymbols, type MarketSymbol } from '@/lib/prices/source';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { cn } from '@/lib/utils';

import {
  demoTradingErrors,
  priceShown,
  type DemoInstrument,
  type DemoPosition,
  type DemoTradingError,
} from './demo-types';
import { MarketView } from './market-view';

type Side = 'buy' | 'sell';

const DECIMAL = /^(0|[1-9][0-9]{0,19})(\.[0-9]{1,10})?$/;
const MARGIN = /^(0|[1-9][0-9]{0,13})(\.[0-9]{1,6})?$/;

const usdt = (value: string): Usdt | null => {
  try {
    return parseUsdt(value);
  } catch {
    return null;
  }
};

/** A USDT value from the database, as text; a dash when it does not parse. */
function Money({ value }: { value: string }) {
  const amount = usdt(value);
  return amount ? <Amount value={amount} /> : <span>—</span>;
}

/**
 * Sends an order to the demo-trading Edge Function, which reads the price on the server.
 * Returns the price it used, or why it refused.
 */
async function sendOrder(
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

/** The demo order ticket: a market order, priced on the server when it arrives. */
function DemoTicket({
  symbol,
  instrument,
  available,
}: {
  symbol: MarketSymbol;
  instrument: DemoInstrument | null;
  available: string;
}) {
  const t = useTranslations('trading');
  const router = useRouter();
  const [side, setSide] = useState<Side>('buy');
  const [margin, setMargin] = useState('');
  const [leverage, setLeverage] = useState('1');
  const [stopLoss, setStopLoss] = useState('');
  const [takeProfit, setTakeProfit] = useState('');
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<{
    margin?: boolean;
    leverage?: boolean;
    levels?: boolean;
  }>({});
  const [outcome, setOutcome] = useState<{ price: string } | { error: DemoTradingError } | null>(
    null,
  );

  const sides = [
    { key: 'buy', Icon: ArrowUpRight, tone: 'text-profit' },
    { key: 'sell', Icon: ArrowDownRight, tone: 'text-loss' },
  ] as const;

  // Display only: margin × leverage. The database works out the real size at the price it gets.
  const marginValue = MARGIN.test(margin.trim()) ? usdt(margin.trim()) : null;
  const leverageValue = /^[1-9][0-9]{0,3}$/.test(leverage.trim()) ? Number(leverage.trim()) : null;
  let positionValue: Usdt | null = null;
  if (marginValue && leverageValue) {
    try {
      positionValue = assertUsdt(marginValue.times(leverageValue));
    } catch {
      positionValue = null;
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!instrument) return;
    const found = {
      margin: !marginValue || marginValue.isZero(),
      leverage: !leverageValue || leverageValue > instrument.max_leverage,
      levels:
        (stopLoss.trim() !== '' && !DECIMAL.test(stopLoss.trim())) ||
        (takeProfit.trim() !== '' && !DECIMAL.test(takeProfit.trim())),
    };
    setProblems(found);
    if (found.margin || found.leverage || found.levels) return;
    setBusy(true);
    setOutcome(null);
    const answer = await sendOrder({
      action: 'open',
      symbol,
      side,
      margin: margin.trim(),
      leverage: leverageValue,
      stopLoss: stopLoss.trim(),
      takeProfit: takeProfit.trim(),
      requestId,
    });
    setBusy(false);
    setOutcome(answer);
    if ('price' in answer) {
      setRequestId(crypto.randomUUID());
      setStopLoss('');
      setTakeProfit('');
      router.refresh();
    }
  }

  return (
    <section aria-labelledby="ticket-title" className="flex flex-col gap-3">
      <h2 id="ticket-title" className="text-lg font-semibold">
        {t('ticket.title')}
      </h2>
      {!instrument ? (
        <Notice title={t('demo.marketClosed')} />
      ) : (
        <form
          className="flex flex-col gap-4 rounded-2xl bg-card p-4"
          noValidate
          onSubmit={submit}
          data-testid="demo-ticket"
        >
          <p className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-muted-foreground">{t('demo.available')}</span>
            <span className="font-semibold">
              <Money value={available} /> USDT
            </span>
          </p>
          <div
            role="group"
            aria-label={t('ticket.side')}
            className="flex flex-wrap rounded-xl bg-muted p-1"
          >
            {sides.map(({ key, Icon, tone }) => (
              <button
                key={key}
                type="button"
                aria-pressed={side === key}
                onClick={() => setSide(key)}
                className={cn(
                  'flex min-h-touch flex-auto pressable items-center justify-center gap-1.5 rounded-lg px-3 font-semibold',
                  side === key
                    ? cn('bg-card shadow-floating', tone)
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Icon aria-hidden="true" className="size-5 shrink-0" />
                {t(`ticket.${key}`)}
              </button>
            ))}
          </div>
          <CodeField
            label={t('demo.margin')}
            hint={t('demo.marginHint', {
              min: priceShown(instrument.min_margin),
              max: priceShown(instrument.max_margin),
            })}
            inputMode="decimal"
            autoComplete="off"
            value={margin}
            onChange={(event) => setMargin(event.target.value)}
            {...(problems.margin && { error: t('demo.errors.bad_input') })}
          />
          <CodeField
            label={t('ticket.leverage')}
            hint={t('demo.leverageHint', { max: instrument.max_leverage })}
            inputMode="numeric"
            autoComplete="off"
            value={leverage}
            onChange={(event) => setLeverage(event.target.value)}
            {...(problems.leverage && { error: t('demo.errors.bad_leverage') })}
          />
          <p className="flex flex-wrap items-baseline justify-between gap-2" aria-live="polite">
            <span className="text-muted-foreground">{t('demo.value')}</span>
            <span className="font-semibold">
              {positionValue ? (
                <>
                  <Amount value={positionValue} precision="short" /> USDT
                </>
              ) : (
                '—'
              )}
            </span>
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <CodeField
              label={t('ticket.stopLoss')}
              hint={t('ticket.optional')}
              inputMode="decimal"
              autoComplete="off"
              className="min-w-0"
              value={stopLoss}
              onChange={(event) => setStopLoss(event.target.value)}
              {...(problems.levels && { error: t('demo.errors.bad_input') })}
            />
            <CodeField
              label={t('ticket.takeProfit')}
              hint={t('ticket.optional')}
              inputMode="decimal"
              autoComplete="off"
              className="min-w-0"
              value={takeProfit}
              onChange={(event) => setTakeProfit(event.target.value)}
            />
          </div>
          {outcome &&
            ('price' in outcome ? (
              <Notice title={t('demo.opened', { price: priceShown(outcome.price) })} />
            ) : (
              <Notice kind="error" title={t(`demo.errors.${outcome.error}`)} />
            ))}
          <Button type="submit" size="large" busy={busy} data-testid="ticket-submit">
            {t(side === 'buy' ? 'ticket.submitBuy' : 'ticket.submitSell')}
          </Button>
          <ul className="flex list-disc flex-col gap-1 ps-5 text-sm text-muted-foreground">
            <li>{t('demo.priceNote')}</li>
            <li>{t('demo.spread', { spread: priceShown(instrument.spread_percent) })}</li>
            <li>{t('demo.stopOutNote', { percent: priceShown(instrument.stop_out_percent) })}</li>
          </ul>
        </form>
      )}
    </section>
  );
}

/** Closing all or part of a position, at the price the server reads. */
function CloseSheet({ position }: { position: DemoPosition }) {
  const t = useTranslations('trading');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [percent, setPercent] = useState('100');
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<DemoTradingError | null>(null);

  async function close() {
    setBusy(true);
    setError(null);
    const answer = await sendOrder({
      action: 'close',
      symbol: position.symbol,
      position: position.id,
      percent,
      requestId,
    });
    setBusy(false);
    if ('error' in answer) {
      setError(answer.error);
      return;
    }
    setRequestId(crypto.randomUUID());
    setOpen(false);
    router.refresh();
  }

  return (
    <Sheet
      open={open}
      onOpenChange={setOpen}
      trigger={<Button variant="secondary">{t('positions.close')}</Button>}
      title={t('positions.closeTitle', { symbol: position.symbol })}
      description={t('positions.closeText')}
      closeLabel={t('positions.dismiss')}
    >
      <div
        role="group"
        aria-label={t('positions.part')}
        className="flex flex-wrap rounded-xl bg-muted p-1"
      >
        {['25', '50', '75', '100'].map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={percent === option}
            onClick={() => setPercent(option)}
            className={cn(
              'flex min-h-touch flex-auto pressable items-center justify-center rounded-lg px-3 font-semibold',
              percent === option
                ? 'bg-card text-foreground shadow-floating'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <bdi dir="ltr">{`${option}%`}</bdi>
          </button>
        ))}
      </div>
      {error && <Notice kind="error" title={t(`demo.errors.${error}`)} />}
      <Button size="large" busy={busy} onClick={close} data-testid="close-submit">
        {/* Isolated left to right, as in the choices above. */}
        {t('positions.closeSubmit', { percent: `\u2066${percent}%\u2069` })}
      </Button>
    </Sheet>
  );
}

/** Changing a position's stop-loss and take-profit. */
function LevelsSheet({ position }: { position: DemoPosition }) {
  const t = useTranslations('trading');
  const router = useRouter();
  const trimmed = (value: string | null) => (value === null ? '' : value.replace(/\.?0+$/, ''));
  const [open, setOpen] = useState(false);
  const [stopLoss, setStopLoss] = useState(trimmed(position.stop_loss));
  const [takeProfit, setTakeProfit] = useState(trimmed(position.take_profit));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<DemoTradingError | null>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    const sl = stopLoss.trim();
    const tp = takeProfit.trim();
    if ((sl && !DECIMAL.test(sl)) || (tp && !DECIMAL.test(tp))) {
      setError('bad_input');
      return;
    }
    setBusy(true);
    setError(null);
    const { error: refused } = await supabaseBrowser().rpc('set_my_demo_position_levels', {
      p_position: position.id,
      p_stop_loss: sl,
      p_take_profit: tp,
    });
    setBusy(false);
    if (refused) {
      const hint = refused.hint as DemoTradingError | undefined;
      setError(
        hint && (demoTradingErrors as readonly string[]).includes(hint)
          ? hint
          : refused.code === '22023'
            ? 'bad_input'
            : 'failed',
      );
      return;
    }
    setOpen(false);
    router.refresh();
  }

  return (
    <Sheet
      open={open}
      onOpenChange={setOpen}
      trigger={<Button variant="secondary">{t('positions.edit')}</Button>}
      title={t('positions.editTitle')}
      description={t('positions.editText')}
      closeLabel={t('positions.dismiss')}
    >
      <form className="flex flex-col gap-4" noValidate onSubmit={save}>
        <CodeField
          label={t('ticket.stopLoss')}
          inputMode="decimal"
          autoComplete="off"
          value={stopLoss}
          onChange={(event) => setStopLoss(event.target.value)}
        />
        <CodeField
          label={t('ticket.takeProfit')}
          inputMode="decimal"
          autoComplete="off"
          value={takeProfit}
          onChange={(event) => setTakeProfit(event.target.value)}
        />
        {error && <Notice kind="error" title={t(`demo.errors.${error}`)} />}
        <Button type="submit" size="large" busy={busy}>
          {t('positions.save')}
        </Button>
      </form>
    </Sheet>
  );
}

function SideTag({ side }: { side: string }) {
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

function Detail({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex flex-col">
      <dt className="text-sm text-muted-foreground">{term}</dt>
      <dd className="font-semibold">{children}</dd>
    </div>
  );
}

const Price = ({ value }: { value: string | null }) => (
  <bdi dir="ltr" className="tabular-nums">
    {priceShown(value)}
  </bdi>
);

/** The open positions with their actions, and the latest closed ones. */
function DemoPositions({ positions }: { positions: DemoPosition[] }) {
  const t = useTranslations('trading.positions');
  const locale = useLocale() as Locale;
  const open = positions.filter((p) => p.status === 'open');
  const closed = positions.filter((p) => p.status === 'closed');

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="positions-title" className="flex flex-col gap-3">
        <h2 id="positions-title" className="text-lg font-semibold">
          {t('title')}
        </h2>
        {open.length === 0 ? (
          <EmptyState icon={Layers} title={t('emptyTitle')} text={t('emptyTextDemo')} />
        ) : (
          <ul className="flex flex-col gap-3" data-testid="demo-positions">
            {open.map((position) => {
              const pnl = position.open_pnl === null ? null : usdt(position.open_pnl);
              return (
                <li key={position.id} className="flex flex-col gap-3 rounded-2xl bg-card p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex flex-wrap items-center gap-2">
                      <bdi dir="ltr" className="font-semibold">
                        {position.symbol}
                      </bdi>
                      <SideTag side={position.side} />
                      <span className="text-sm text-muted-foreground">
                        {t('leverage', { leverage: position.leverage })}
                      </span>
                    </span>
                    <span className="flex flex-col items-end">
                      <span className="text-sm text-muted-foreground">{t('openPnl')}</span>
                      {pnl ? <ProfitLoss value={pnl} /> : <span>—</span>}
                    </span>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {position.market_price === null
                      ? t('noPrice')
                      : t('pnlAt', { price: priceShown(position.market_price) })}
                  </p>
                  <dl className="grid grid-cols-2 gap-3">
                    <Detail term={t('margin')}>
                      <Money value={position.margin} /> USDT
                    </Detail>
                    <Detail term={t('entry')}>
                      <Price value={position.entry_price} />
                    </Detail>
                    <Detail term={t('stopLoss')}>
                      {position.stop_loss === null ? (
                        t('none')
                      ) : (
                        <Price value={position.stop_loss} />
                      )}
                    </Detail>
                    <Detail term={t('takeProfit')}>
                      {position.take_profit === null ? (
                        t('none')
                      ) : (
                        <Price value={position.take_profit} />
                      )}
                    </Detail>
                    <Detail term={t('stopOut')}>
                      <Price value={position.stop_out_price} />
                    </Detail>
                  </dl>
                  <div className="flex flex-wrap gap-2">
                    <LevelsSheet position={position} />
                    <CloseSheet position={position} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {closed.length > 0 && (
        <section aria-labelledby="closed-title" className="flex flex-col gap-3">
          <h2 id="closed-title" className="text-lg font-semibold">
            {t('recentTitle')}
          </h2>
          <ul className="flex flex-col divide-y divide-border rounded-2xl bg-card">
            {closed.map((position) => {
              const result = usdt(position.closed_pnl);
              return (
                <li
                  key={position.id}
                  className="flex flex-wrap items-center justify-between gap-2 p-4"
                >
                  <span className="flex flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <bdi dir="ltr" className="font-semibold">
                        {position.symbol}
                      </bdi>
                      <SideTag side={position.side} />
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {position.close_reason && t(`reasons.${position.close_reason}`)}
                      {position.closed_at && (
                        <>
                          {' · '}
                          <LocalTime iso={position.closed_at} locale={locale} />
                        </>
                      )}
                    </span>
                  </span>
                  <span className="flex flex-col items-end">
                    <span className="text-sm text-muted-foreground">{t('result')}</span>
                    {result ? <ProfitLoss value={result} /> : <span>—</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

/**
 * Personal demo trading (redesign step 9b-1): the market, the order ticket and the
 * positions. Virtual money only; every order is priced and checked on the server.
 */
export function DemoTrading({
  instruments,
  positions,
  available,
  closed,
}: {
  instruments: DemoInstrument[];
  positions: DemoPosition[];
  available: string;
  /** True while the admin has not opened demo trading. */
  closed: boolean;
}) {
  const t = useTranslations('trading.demo');
  const tp = useTranslations('trading.positions');
  const tt = useTranslations('trading.ticket');
  const [symbol, setSymbol] = useState<MarketSymbol>(
    (instruments[0]?.symbol as MarketSymbol | undefined) ?? marketSymbols[0],
  );
  const instrument = instruments.find((item) => item.symbol === symbol) ?? null;

  return (
    <div className="flex rise-stagger flex-col gap-6">
      <MarketView symbol={symbol} onSymbolChange={setSymbol} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {closed ? (
          <section aria-labelledby="ticket-title" className="flex flex-col gap-3">
            <h2 id="ticket-title" className="text-lg font-semibold">
              {tt('title')}
            </h2>
            <div className="flex flex-col items-start gap-3 rounded-2xl bg-card p-5">
              <p className="text-lg font-semibold">{t('closedTitle')}</p>
              <p className="text-muted-foreground">{t('closedText')}</p>
              <Link href={screens.demoTrades} className={buttonStyles({ variant: 'secondary' })}>
                {tp('toManager')}
              </Link>
            </div>
          </section>
        ) : (
          <DemoTicket symbol={symbol} instrument={instrument} available={available} />
        )}
        <DemoPositions positions={positions} />
      </div>
    </div>
  );
}
