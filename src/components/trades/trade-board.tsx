'use client';

import {
  KeyRound,
  Layers,
  LogIn,
  Search,
  ShieldAlert,
  Ticket,
  Timer,
  TrendingDown,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type FormEvent, type ReactNode } from 'react';

import { Amount } from '@/components/ui/amount';
import { Button } from '@/components/ui/button';
import { buttonStyles } from '@/components/ui/button-styles';
import { EmptyState, Notice, Progress, Tag } from '@/components/ui/display';
import { Checkbox, CodeField } from '@/components/ui/field';
import { MiniCandles } from '@/components/trading/mini-candles';
import { Row } from '@/components/ui/list';
import { Sheet } from '@/components/ui/overlay';
import { CopyText } from '@/components/wallet/copy-text';
import { LocalTime } from '@/components/wallet/local-time';
import { Link, useRouter } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { parseUsdt } from '@/lib/money';
import { formatUsdt } from '@/lib/money/format';
import { screens } from '@/lib/navigation';
import { cn } from '@/lib/utils';
import { supabaseBrowser } from '@/lib/supabase/browser';
import {
  isJoinAmount,
  joinErrorKey,
  normalizeCode,
  plannedLoss,
  type JoinErrorKey,
} from '@/lib/trades/join';

import { TimeLeft } from './time-left';
import type { TradeCard, TradingLimits } from './types';

/** A decimal from the database without its trailing zeros, for a field: "500.000000" → "500". */
const plain = (value: string) => parseUsdt(value).toFixed();

/** One fact of a trade card, as a small tile. */
function Fact({
  label,
  wide = false,
  children,
}: {
  label: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn('flex min-w-0 flex-col gap-1 rounded-xl bg-muted p-3', wide && 'col-span-2')}
    >
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="font-semibold wrap-anywhere">{children}</dd>
    </div>
  );
}

function Card({
  trade,
  limits,
  canJoin,
  onJoin,
}: {
  trade: TradeCard;
  limits: TradingLimits;
  canJoin: boolean;
  onJoin: () => void;
}) {
  const t = useTranslations('trades');
  const locale = useLocale() as Locale;
  const scheduled = trade.phase === 'scheduled';
  const note = (locale === 'ar' ? trade.note_ar : trade.note_en) ?? trade.note_ar ?? trade.note_en;
  const allowed = trade.my_allowed ? parseUsdt(trade.my_allowed) : null;
  const enough = allowed !== null && allowed.gte(trade.min_per_user);
  const cap = parseUsdt(trade.cap);
  const remaining = parseUsdt(trade.remaining);
  const total = limits.weekly_trades;

  return (
    <li
      data-testid="trade-card"
      data-code={trade.code}
      className="flex flex-col gap-4 rounded-2xl bg-card p-4 shadow-floating sm:p-5"
    >
      {/* Direction A: the instrument as the title, then three large figures. */}
      <div className="flex flex-wrap items-start gap-3">
        <span
          aria-hidden="true"
          className="inline-flex size-12 shrink-0 items-center justify-center rounded-xl bg-gold/15 font-display text-sm font-semibold text-gold"
        >
          <bdi dir="ltr">{trade.instrument.slice(0, 3)}</bdi>
        </span>
        <div className="flex min-w-0 grow basis-32 flex-col">
          <h3 className="font-display text-xl font-semibold">
            <bdi dir="ltr">{trade.instrument}</bdi>
          </h3>
          <span className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
            <Timer aria-hidden="true" className="size-4 shrink-0" />
            {scheduled ? t('card.opensIn') : t('card.closesIn')}{' '}
            <span className="font-semibold text-foreground">
              <TimeLeft target={scheduled ? trade.entry_opens_at : trade.entry_closes_at} />
            </span>
          </span>
        </div>
        {scheduled && <Tag>{t('card.scheduled')}</Tag>}
      </div>

      <MiniCandles
        instrument={trade.instrument}
        label={t('card.chart', { instrument: trade.instrument })}
      />

      <dl className="flex flex-wrap gap-2">
        <div className="flex min-w-0 flex-1 basis-36 flex-col gap-1 rounded-xl bg-loss/10 p-3">
          <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <TrendingDown aria-hidden="true" className="size-4 shrink-0" />
            {t('card.maxLoss')}
          </dt>
          <dd className="font-display font-semibold text-loss" data-testid="card-max-loss">
            {t('card.maxLossValue', { percent: trade.max_loss_percent })}
          </dd>
        </div>
        <div className="flex min-w-0 flex-1 basis-36 flex-col gap-1 rounded-xl bg-muted p-3">
          <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldAlert aria-hidden="true" className="size-4 shrink-0" />
            {t('card.stopLoss')}
          </dt>
          <dd className="font-display text-lg font-semibold wrap-anywhere">
            <bdi dir="ltr" className="tabular-nums" data-testid="card-stop-loss">
              {trade.stop_loss_level}
            </bdi>
          </dd>
        </div>
      </dl>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted py-1 ps-4 pe-1">
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className="text-sm text-muted-foreground">{t('card.code')}</span>
          <bdi
            dir="ltr"
            className="min-w-0 font-display text-lg font-semibold wrap-anywhere tabular-nums"
          >
            {trade.code}
          </bdi>
        </span>
        <CopyText
          value={trade.code}
          label={t('card.copy')}
          done={t('card.copied')}
          className="max-w-full"
        />
      </div>

      <Progress
        label={t('card.remaining')}
        value={remaining.toNumber()}
        max={cap.toNumber()}
        text={t('card.capLeft', {
          remaining: formatUsdt(remaining, 'short').text,
          cap: formatUsdt(cap, 'short').text,
        })}
      />

      {/* The facts as small tiles, two to a row, so the card stays short. */}
      <dl className="grid grid-cols-2 gap-2">
        <Fact label={t('card.perUser')}>
          <bdi dir="ltr" className="tabular-nums">
            <Amount value={parseUsdt(trade.min_per_user)} precision="short" />
            {' – '}
            <Amount value={parseUsdt(trade.max_per_user)} precision="short" />
          </bdi>
        </Fact>
        <Fact label={t('card.closesAt')}>
          <LocalTime iso={trade.entry_closes_at} locale={locale} />
        </Fact>
        {trade.my_amount ? (
          <Fact label={t('card.joined')} wide>
            <span data-testid="card-joined">
              <Amount value={parseUsdt(trade.my_amount)} />
            </span>
          </Fact>
        ) : (
          allowed && (
            <Fact label={t('card.yourMax')} wide>
              <span data-testid="card-allowed">
                <Amount value={allowed} />
              </span>
            </Fact>
          )
        )}
      </dl>

      {!trade.quota_exempt && total !== null && (
        <p
          data-testid="card-quota"
          className="flex items-center gap-2 text-sm text-muted-foreground"
        >
          <Ticket aria-hidden="true" className="size-4 shrink-0" />
          {t('limits.tradesLeft', {
            left: Math.max(0, total - limits.used_this_week),
            total,
          })}
        </p>
      )}
      {(trade.allow_auto || trade.quota_exempt) && (
        <div className="flex flex-wrap gap-2">
          {trade.allow_auto && <Tag>{t('card.auto')}</Tag>}
          {trade.quota_exempt && <Tag>{t('card.exempt')}</Tag>}
        </div>
      )}
      {note && (
        <p className="rounded-xl bg-muted p-3 text-muted-foreground">
          <span className="font-semibold text-foreground">{t('card.note')}: </span>
          {note}
        </p>
      )}
      {!trade.my_amount && !scheduled && (
        <Button size="large" onClick={onJoin} disabled={!canJoin || !enough}>
          <LogIn aria-hidden="true" className="size-5 shrink-0" />
          {t('card.join')}
        </Button>
      )}
    </li>
  );
}

function JoinForm({ trade, onJoined }: { trade: TradeCard; onJoined: () => void }) {
  const t = useTranslations('trades');
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [amount, setAmount] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [problems, setProblems] = useState({ amount: false, confirmed: false });
  const [error, setError] = useState<JoinErrorKey | null>(null);
  const [busy, setBusy] = useState(false);
  const allowed = trade.my_allowed ?? '0';
  const loss = plannedLoss(amount, trade.max_loss_percent);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = { amount: !isJoinAmount(amount), confirmed: !confirmed };
    setProblems(found);
    if (found.amount || found.confirmed) return;
    setBusy(true);
    setError(null);
    const { data, error: refused } = await supabaseBrowser().rpc('join_trade', {
      p_code: trade.code,
      p_amount: amount.trim(),
      p_request_id: requestId,
    });
    setBusy(false);
    if (refused) {
      setError(joinErrorKey(refused));
      return;
    }
    if (data === null) {
      setError('entry_closed');
      return;
    }
    setRequestId(crypto.randomUUID());
    onJoined();
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
      {error && <Notice kind="error" title={t(`errors.${error}`)} />}
      <div className="divide-y rounded-xl bg-card px-4">
        <Row label={t('card.stopLoss')}>
          <bdi dir="ltr" className="tabular-nums">
            {trade.stop_loss_level}
          </bdi>
        </Row>
        <Row label={t('card.maxLoss')}>
          {t('card.maxLossValue', { percent: trade.max_loss_percent })}
        </Row>
      </div>
      <CodeField
        label={t('join.amount')}
        hint={t('join.amountHint', { min: plain(trade.min_per_user), max: plain(allowed) })}
        inputMode="decimal"
        autoComplete="off"
        value={amount}
        onChange={(event) => setAmount(event.target.value)}
        {...(problems.amount && { error: t('errors.amount') })}
      />
      <div>
        <Button type="button" variant="secondary" onClick={() => setAmount(plain(allowed))}>
          {t('join.useMax')}
        </Button>
      </div>
      {loss && <p data-testid="join-loss">{t('join.lossEstimate', { amount: loss.toFixed(6) })}</p>}
      <p className="text-muted-foreground">{t('join.final')}</p>
      <p className="text-muted-foreground">{t('join.risk')}</p>
      <div className="flex flex-col gap-1">
        <Checkbox
          label={t('join.confirm')}
          checked={confirmed}
          onChange={(event) => setConfirmed(event.target.checked)}
          {...(problems.confirmed && { 'aria-invalid': true })}
        />
        {problems.confirmed && <p className="text-sm text-destructive">{t('join.confirmError')}</p>}
      </div>
      <div>
        <Button type="submit" busy={busy}>
          {t('join.submit')}
        </Button>
      </div>
    </form>
  );
}

/**
 * The open trades, the code box and joining. Every limit shown comes from the database; it
 * checks them all again when the person joins.
 */
export function TradeBoard({ cards, limits }: { cards: TradeCard[]; limits: TradingLimits }) {
  const t = useTranslations('trades');
  const demo = useTranslations('demo.fromReal');
  const router = useRouter();
  const [selected, setSelected] = useState<TradeCard | null>(null);
  const [code, setCode] = useState('');
  const [codeOutcome, setCodeOutcome] = useState<'notFound' | 'entryClosed' | JoinErrorKey | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [joined, setJoined] = useState(false);
  // Without a real balance, a code offers the same trade in demo, or a deposit (step 9a).
  const [noBalance, setNoBalance] = useState<TradeCard | null>(null);
  const canJoin = limits.trades_open && !limits.kill_switch;

  async function findCode(event: FormEvent) {
    event.preventDefault();
    const wanted = normalizeCode(code);
    if (!wanted) return;
    setBusy(true);
    setCodeOutcome(null);
    setJoined(false);
    const { data, error } = await supabaseBrowser().rpc('find_trade_by_code', { p_code: wanted });
    setBusy(false);
    if (error) {
      setCodeOutcome(joinErrorKey(error));
      return;
    }
    const id = data?.[0]?.id;
    if (id === undefined) {
      setCodeOutcome('notFound');
      return;
    }
    const card = cards.find((candidate) => candidate.id === id);
    if (!card) setCodeOutcome('entryClosed');
    else if (card.my_amount) setCodeOutcome('already_joined');
    else if (card.phase === 'scheduled') setCodeOutcome('not_open_yet');
    else if (parseUsdt(limits.available).isZero()) setNoBalance(card);
    else setSelected(card);
  }

  return (
    <>
      <section
        aria-labelledby="code-title"
        className="flex flex-col gap-3 rounded-2xl bg-card p-4 sm:p-5"
      >
        <div className="flex min-w-0 flex-col">
          <h2 id="code-title" className="text-lg font-semibold">
            {t('code.title')}
          </h2>
          <p className="text-sm text-muted-foreground">{t('code.intro')}</p>
        </div>
        {codeOutcome && (
          <Notice
            kind="error"
            title={
              codeOutcome === 'notFound' || codeOutcome === 'entryClosed'
                ? t(`code.${codeOutcome}`)
                : t(`errors.${codeOutcome}`)
            }
          />
        )}
        {/* One line: the code and a round search button, as in a search bar. */}
        <form className="flex items-start gap-2" onSubmit={findCode} noValidate>
          <div className="min-w-0 flex-1">
            <CodeField
              icon={KeyRound}
              label={t('code.label')}
              labelHidden
              placeholder={t('code.hint')}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={32}
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
          </div>
          <Button
            type="submit"
            busy={busy}
            title={t('code.submit')}
            className="size-12 min-h-12 shrink-0 px-0 py-0"
          >
            {!busy && <Search aria-hidden="true" className="size-5" />}
            <span className="sr-only">{t('code.submit')}</span>
          </Button>
        </form>
      </section>

      <section aria-labelledby="open-title" className="flex flex-col gap-3">
        <h2 id="open-title" className="text-lg font-semibold">
          {t('list.title')}
        </h2>
        {joined && <Notice title={t('join.done')} />}
        {cards.length === 0 ? (
          <EmptyState
            icon={Layers}
            title={t('list.emptyTitle')}
            text={t('list.emptyText')}
            action={
              <Link href={screens.demoTrades} className={buttonStyles({ variant: 'secondary' })}>
                {t('list.toDemo')}
              </Link>
            }
          />
        ) : (
          <ul data-wide className="grid grid-cols-1 gap-3 lg:grid-cols-2 lg:items-start">
            {cards.map((card) => (
              <Card
                key={card.id}
                trade={card}
                limits={limits}
                canJoin={canJoin}
                onJoin={() => {
                  setJoined(false);
                  setSelected(card);
                }}
              />
            ))}
          </ul>
        )}
      </section>

      <Sheet
        open={noBalance !== null}
        onOpenChange={(open) => !open && setNoBalance(null)}
        title={demo('title')}
        closeLabel={t('join.close')}
      >
        {noBalance && (
          <div data-testid="no-balance-offer" className="flex flex-col gap-4">
            <p>{demo('text', { instrument: noBalance.instrument })}</p>
            <div className="flex flex-wrap gap-3">
              <Link
                href={`${screens.demoTrades}?code=${encodeURIComponent(noBalance.code)}`}
                className={buttonStyles({ variant: 'primary' })}
              >
                {demo('toDemo')}
              </Link>
              <Link href="/real/wallet/deposit" className={buttonStyles({ variant: 'secondary' })}>
                {demo('deposit')}
              </Link>
            </div>
          </div>
        )}
      </Sheet>

      <Sheet
        open={selected !== null}
        onOpenChange={(open) => !open && setSelected(null)}
        title={selected ? t('join.title', { instrument: selected.instrument }) : ''}
        closeLabel={t('join.close')}
      >
        {selected && (
          <JoinForm
            key={selected.id}
            trade={selected}
            onJoined={() => {
              setSelected(null);
              setJoined(true);
              setCode('');
              router.refresh();
            }}
          />
        )}
      </Sheet>
    </>
  );
}
