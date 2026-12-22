'use client';

import {
  ArrowDownRight,
  ArrowUpRight,
  Crosshair,
  Layers,
  NotebookPen,
  Plus,
  X,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Amount, ProfitLoss } from '@/components/ui/amount';
import { Button } from '@/components/ui/button';
import { buttonStyles } from '@/components/ui/button-styles';
import { EmptyState, Notice } from '@/components/ui/display';
import { CodeField, TextAreaField } from '@/components/ui/field';
import { InfoTip, Sheet } from '@/components/ui/overlay';
import { LocalTime } from '@/components/wallet/local-time';
import { Link, useRouter } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { assertUsdt, type Usdt } from '@/lib/money';
import { screens } from '@/lib/navigation';
import { marketSymbols, type MarketSymbol } from '@/lib/prices/source';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { cn } from '@/lib/utils';

import { DemoOrders } from './demo-orders';
import { DECIMAL, Detail, Money, Price, refusalOf, sendOrder, SideTag, usdt } from './demo-parts';
import { DemoStatsSection } from './demo-stats';
import {
  priceShown,
  type DemoInstrument,
  type DemoOrder,
  type DemoOrderRules,
  type DemoPosition,
  type DemoStats,
  type DemoTradingError,
} from './demo-types';
import { marginShare } from './margin-share';
import { MarketView } from './market-view';

type Side = 'buy' | 'sell';
type Kind = 'market' | 'limit' | 'stop';

/** Quick shares of the available balance for the margin field. */
const SHARES = [25, 50, 75, 100] as const;
const LEVERAGE_STEPS = [1, 2, 5, 10, 20, 50, 100];
const MARGIN = /^(0|[1-9][0-9]{0,13})(\.[0-9]{1,6})?$/;

/**
 * The demo order ticket. A market order is priced on the server when it arrives; a limit or
 * stop order (step 9b-2) waits for its price, holding its margin until then.
 */
function DemoTicket({
  symbol,
  instrument,
  available,
  orderRules,
  competition,
}: {
  symbol: MarketSymbol;
  instrument: DemoInstrument | null;
  available: string;
  orderRules: DemoOrderRules;
  /** The competition whose account trades (step 9c-1); null for the personal account. */
  competition: number | null;
}) {
  const t = useTranslations('trading');
  const router = useRouter();
  const [side, setSide] = useState<Side>('buy');
  const [kind, setKind] = useState<Kind>('market');
  const [level, setLevel] = useState('');
  const [margin, setMargin] = useState('');
  const [leverage, setLeverage] = useState('1');
  const [stopLoss, setStopLoss] = useState('');
  const [takeProfit, setTakeProfit] = useState('');
  const [showLevels, setShowLevels] = useState(false);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<{
    margin?: boolean;
    leverage?: boolean;
    levels?: boolean;
    level?: boolean;
  }>({});
  const [outcome, setOutcome] = useState<
    { price: string; placed: boolean } | { error: DemoTradingError } | null
  >(null);
  // Pending orders show only once the admin has opened them.
  const pending = kind !== 'market' && orderRules.open;

  const sides = [
    { key: 'buy', Icon: ArrowUpRight, tone: 'text-profit' },
    { key: 'sell', Icon: ArrowDownRight, tone: 'text-loss' },
  ] as const;

  const levelsShown = showLevels || stopLoss !== '' || takeProfit !== '' || !!problems.levels;
  // The usual steps up to the instrument's own maximum, which is always offered.
  const leverageSteps = instrument
    ? [
        ...new Set([
          ...LEVERAGE_STEPS.filter((step) => step < instrument.max_leverage),
          instrument.max_leverage,
        ]),
      ]
    : [];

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
      level: pending && !DECIMAL.test(level.trim()),
    };
    setProblems(found);
    if (found.margin || found.leverage || found.levels || found.level) return;
    setBusy(true);
    setOutcome(null);
    const answer = await sendOrder({
      action: pending ? 'place' : 'open',
      symbol,
      side,
      ...(pending && { orderType: kind, level: level.trim() }),
      margin: margin.trim(),
      leverage: leverageValue,
      stopLoss: stopLoss.trim(),
      takeProfit: takeProfit.trim(),
      requestId,
      ...(competition !== null && { competition }),
    });
    setBusy(false);
    setOutcome('price' in answer ? { ...answer, placed: pending } : answer);
    if ('price' in answer) {
      setRequestId(crypto.randomUUID());
      setStopLoss('');
      setTakeProfit('');
      setLevel('');
      router.refresh();
    }
  }

  return (
    <section aria-labelledby="ticket-title" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 id="ticket-title" className="text-lg font-semibold">
          {t('ticket.title')}
        </h2>
        {instrument && (
          <InfoTip label={t('ticket.notes')}>
            <ul className="flex list-disc flex-col gap-1 ps-4">
              {pending ? (
                <li>
                  {orderRules.days === null
                    ? t('orders.heldUntilCancelled')
                    : t('orders.heldDays', { days: orderRules.days })}
                </li>
              ) : (
                <li>{t('demo.priceNote')}</li>
              )}
              <li>{t('demo.spread', { spread: priceShown(instrument.spread_percent) })}</li>
              <li>{t('demo.stopOutNote', { percent: priceShown(instrument.stop_out_percent) })}</li>
            </ul>
          </InfoTip>
        )}
      </div>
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
          {orderRules.open && (
            <div
              role="group"
              aria-label={t('orders.kind')}
              className="flex flex-wrap rounded-xl bg-muted p-1"
            >
              {(['market', 'limit', 'stop'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={kind === option}
                  onClick={() => setKind(option)}
                  className={cn(
                    'flex min-h-touch flex-auto pressable items-center justify-center rounded-lg px-3 font-semibold',
                    kind === option
                      ? 'bg-card text-foreground shadow-floating'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t(`orders.kinds.${option}`)}
                </button>
              ))}
            </div>
          )}
          {pending && (
            <CodeField
              label={t('orders.level')}
              hint={t(`orders.levelHint.${side}_${kind}`)}
              inputMode="decimal"
              autoComplete="off"
              value={level}
              onChange={(event) => setLevel(event.target.value)}
              data-testid="ticket-level"
              {...(problems.level && { error: t('demo.errors.bad_input') })}
            />
          )}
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
          <div
            role="group"
            aria-label={t('ticket.shareLabel')}
            className="-mt-2 flex flex-wrap gap-2"
          >
            {SHARES.map((percent) => (
              <button
                key={percent}
                type="button"
                onClick={() => setMargin(marginShare(available, instrument.max_margin, percent))}
                className="flex min-h-touch min-w-touch flex-1 pressable items-center justify-center rounded-full bg-muted px-3 text-sm font-semibold text-muted-foreground hover:text-foreground"
              >
                {percent === 100 ? t('ticket.shareAll') : <bdi dir="ltr">{`${percent}%`}</bdi>}
              </button>
            ))}
          </div>
          <CodeField
            label={t('ticket.leverage')}
            hint={t('demo.leverageHint', { max: instrument.max_leverage })}
            inputMode="numeric"
            autoComplete="off"
            value={leverage}
            onChange={(event) => setLeverage(event.target.value)}
            {...(problems.leverage && { error: t('demo.errors.bad_leverage') })}
          />
          <div
            role="group"
            aria-label={t('ticket.leverage')}
            className="-mt-2 scrollbar-none flex gap-2 overflow-x-auto"
          >
            {leverageSteps.map((step) => (
              <button
                key={step}
                type="button"
                aria-pressed={leverage.trim() === String(step)}
                onClick={() => setLeverage(String(step))}
                className={cn(
                  'flex min-h-touch min-w-touch shrink-0 pressable items-center justify-center rounded-full px-3 text-sm font-semibold',
                  leverage.trim() === String(step)
                    ? 'bg-tint/15 text-tint ring-1 ring-tint/30'
                    : 'bg-muted text-muted-foreground hover:text-foreground',
                )}
              >
                <bdi dir="ltr">{`×${step}`}</bdi>
              </button>
            ))}
          </div>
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
          {levelsShown ? (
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
          ) : (
            <Button
              variant="secondary"
              aria-expanded={false}
              className="max-w-full self-start"
              onClick={() => setShowLevels(true)}
            >
              <Plus aria-hidden="true" className="size-5 shrink-0" />
              {t('ticket.addLevels')}
            </Button>
          )}
          {outcome &&
            ('price' in outcome ? (
              <Notice
                title={
                  outcome.placed
                    ? t('orders.placed')
                    : t('demo.opened', { price: priceShown(outcome.price) })
                }
              />
            ) : (
              <Notice kind="error" title={t(`demo.errors.${outcome.error}`)} />
            ))}
          <Button type="submit" size="large" busy={busy} data-testid="ticket-submit">
            {pending
              ? t(side === 'buy' ? 'orders.submitBuy' : 'orders.submitSell')
              : t(side === 'buy' ? 'ticket.submitBuy' : 'ticket.submitSell')}
          </Button>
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
      trigger={
        <Button variant="secondary" className="max-w-full px-4 wrap-anywhere">
          <X aria-hidden="true" className="size-4 shrink-0" />
          {t('positions.close')}
        </Button>
      }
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
      setError(refusalOf(refused));
      return;
    }
    setOpen(false);
    router.refresh();
  }

  return (
    <Sheet
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button variant="secondary" className="max-w-full px-4 wrap-anywhere">
          <Crosshair aria-hidden="true" className="size-4 shrink-0" />
          {t('positions.edit')}
        </Button>
      }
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

/** The person's private note on a position, open or closed. */
function NoteSheet({ position }: { position: DemoPosition }) {
  const t = useTranslations('trading');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState(position.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<DemoTradingError | null>(null);
  const tooLong = note.trim().length > 500;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (tooLong) {
      setError('note_too_long');
      return;
    }
    setBusy(true);
    setError(null);
    const { error: refused } = await supabaseBrowser().rpc('set_my_demo_position_note', {
      p_position: position.id,
      p_note: note,
    });
    setBusy(false);
    if (refused) {
      setError(refusalOf(refused));
      return;
    }
    setOpen(false);
    router.refresh();
  }

  return (
    <Sheet
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button
          variant="secondary"
          className="max-w-full px-4 wrap-anywhere"
          data-testid="note-open"
        >
          <NotebookPen aria-hidden="true" className="size-5 shrink-0" />
          {t(position.note ? 'notes.edit' : 'notes.add')}
        </Button>
      }
      title={t('notes.title', { symbol: position.symbol })}
      description={t('notes.text')}
      closeLabel={t('positions.dismiss')}
    >
      <form className="flex flex-col gap-4" noValidate onSubmit={save}>
        <TextAreaField
          label={t('notes.label')}
          hint={t('notes.count', { count: note.trim().length })}
          value={note}
          maxLength={600}
          onChange={(event) => setNote(event.target.value)}
          {...(tooLong && { error: t('demo.errors.note_too_long') })}
        />
        {error && error !== 'note_too_long' && (
          <Notice kind="error" title={t(`demo.errors.${error}`)} />
        )}
        <Button type="submit" size="large" busy={busy}>
          {t('positions.save')}
        </Button>
      </form>
    </Sheet>
  );
}

/** The note under a position, when there is one. */
function NoteText({ note }: { note: string | null }) {
  const t = useTranslations('trading.notes');
  if (!note) return null;
  return (
    // The person may write in either language: the text finds its own direction.
    <p
      dir="auto"
      className="rounded-xl bg-muted px-3 py-2 text-sm wrap-anywhere whitespace-pre-line"
    >
      <span className="sr-only">{t('label')}: </span>
      {note}
    </p>
  );
}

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
                  <NoteText note={position.note} />
                  <div className="flex flex-wrap gap-2">
                    <LevelsSheet position={position} />
                    <CloseSheet position={position} />
                    <NoteSheet position={position} />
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
                <li key={position.id} className="flex flex-col gap-3 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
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
                  </div>
                  <NoteText note={position.note} />
                  <div>
                    <NoteSheet position={position} />
                  </div>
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
 * Personal demo trading (redesign steps 9b-1 and 9b-2): the market, the order ticket, the
 * pending orders, the positions and the period's figures. Virtual money only; every order is
 * priced and checked on the server.
 */
export function DemoTrading({
  instruments,
  positions,
  orders,
  orderRules,
  stats,
  available,
  closed,
  competition,
}: {
  instruments: DemoInstrument[];
  positions: DemoPosition[];
  orders: DemoOrder[];
  orderRules: DemoOrderRules;
  /** Null when the figures could not be read; the rest of the screen still works. */
  stats: DemoStats | null;
  available: string;
  /** True while the admin has not opened demo trading. */
  closed: boolean;
  /**
   * The competition whose account the screen trades (step 9c-1), and whether it still
   * trades; null for the personal account.
   */
  competition: { id: number; trading: boolean } | null;
}) {
  const tc = useTranslations('trading.competition');
  const t = useTranslations('trading.demo');
  const tp = useTranslations('trading.positions');
  const tt = useTranslations('trading.ticket');
  const [symbol, setSymbol] = useState<MarketSymbol>(
    (instruments[0]?.symbol as MarketSymbol | undefined) ?? marketSymbols[0],
  );
  const instrument = instruments.find((item) => item.symbol === symbol) ?? null;

  return (
    // Wide screens: the chart, orders and stats on one side, the ticket beside them.
    <div data-wide className="grid rise-stagger grid-cols-1 gap-6 lg:grid-cols-3 lg:items-start">
      <div className="min-w-0 lg:col-span-2">
        <MarketView symbol={symbol} onSymbolChange={setSymbol} />
      </div>
      <div className="min-w-0 lg:sticky lg:top-24 lg:col-start-3 lg:row-span-3 lg:row-start-1">
        {competition && !competition.trading ? (
          <section aria-labelledby="ticket-title" className="flex flex-col gap-3">
            <h2 id="ticket-title" className="text-lg font-semibold">
              {tt('title')}
            </h2>
            <div className="flex flex-col items-start gap-3 rounded-2xl bg-card p-5">
              <p className="text-lg font-semibold">{tc('overTitle')}</p>
              <p className="text-muted-foreground">{tc('overText')}</p>
              <Link
                href={screens.demoCompetition}
                className={buttonStyles({ variant: 'secondary' })}
              >
                {tc('toCompetition')}
              </Link>
            </div>
          </section>
        ) : closed ? (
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
          <DemoTicket
            symbol={symbol}
            instrument={instrument}
            available={available}
            orderRules={orderRules}
            competition={competition?.id ?? null}
          />
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-6 lg:col-span-2">
        <DemoOrders orders={orders} />
        <DemoPositions positions={positions} />
      </div>
      {stats && (
        <div className="min-w-0 lg:col-span-2">
          <DemoStatsSection stats={stats} />
        </div>
      )}
    </div>
  );
}
