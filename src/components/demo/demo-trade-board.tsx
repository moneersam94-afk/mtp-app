'use client';

import { KeyRound, Layers, LogIn, Search, ShieldAlert, Timer, TrendingDown } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { TimeLeft } from '@/components/trades/time-left';
import { Amount } from '@/components/ui/amount';
import { Button } from '@/components/ui/button';
import { EmptyState, Notice, Tag } from '@/components/ui/display';
import { Checkbox, CodeField } from '@/components/ui/field';
import { MiniCandles } from '@/components/trading/mini-candles';
import { Row } from '@/components/ui/list';
import { Sheet } from '@/components/ui/overlay';
import { CopyText } from '@/components/wallet/copy-text';
import { LocalTime } from '@/components/wallet/local-time';
import { useRouter } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { parseUsdt } from '@/lib/money';
import { supabaseBrowser } from '@/lib/supabase/browser';
import {
  isJoinAmount,
  joinErrorKey,
  normalizeCode,
  plannedLoss,
  type JoinErrorKey,
} from '@/lib/trades/join';

import type { DemoTradeCard } from './types';

/** A decimal from the database without its trailing zeros, for a field: "500.000000" → "500". */
const plain = (value: string) => parseUsdt(value).toFixed();

function Card({ trade, onJoin }: { trade: DemoTradeCard; onJoin: () => void }) {
  const t = useTranslations('trades');
  const locale = useLocale() as Locale;
  const scheduled = trade.phase === 'scheduled';
  const note = (locale === 'ar' ? trade.note_ar : trade.note_en) ?? trade.note_ar ?? trade.note_en;
  const allowed = trade.my_allowed ? parseUsdt(trade.my_allowed) : null;
  const enough = allowed !== null && allowed.gte(trade.min_per_user);

  return (
    <li
      data-testid="demo-trade-card"
      data-code={trade.code}
      className="flex flex-col gap-4 rounded-2xl bg-card p-4 shadow-floating sm:p-5"
    >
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
          <dd className="font-display font-semibold text-loss">
            {t('card.maxLossValue', { percent: trade.max_loss_percent })}
          </dd>
        </div>
        <div className="flex min-w-0 flex-1 basis-36 flex-col gap-1 rounded-xl bg-muted p-3">
          <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldAlert aria-hidden="true" className="size-4 shrink-0" />
            {t('card.stopLoss')}
          </dt>
          <dd className="font-display text-lg font-semibold wrap-anywhere">
            <bdi dir="ltr" className="tabular-nums">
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

      <div className="divide-y">
        <Row label={t('card.perUser')}>
          <bdi dir="ltr" className="tabular-nums">
            <Amount value={parseUsdt(trade.min_per_user)} precision="short" />
            {' – '}
            <Amount value={parseUsdt(trade.max_per_user)} precision="short" />
          </bdi>
        </Row>
        <Row label={t('card.closesAt')}>
          <LocalTime iso={trade.entry_closes_at} locale={locale} />
        </Row>
        {trade.my_amount ? (
          <Row label={t('card.joined')}>
            <span data-testid="demo-card-joined" className="font-semibold">
              <Amount value={parseUsdt(trade.my_amount)} />
            </span>
          </Row>
        ) : (
          allowed && (
            <Row label={t('card.yourMax')}>
              <span data-testid="demo-card-allowed" className="font-semibold">
                <Amount value={allowed} />
              </span>
            </Row>
          )
        )}
      </div>

      {trade.allow_auto && (
        <div className="flex flex-wrap gap-2">
          <Tag>{t('card.auto')}</Tag>
        </div>
      )}
      {note && (
        <p className="rounded-xl bg-muted p-3 text-muted-foreground">
          <span className="font-semibold text-foreground">{t('card.note')}: </span>
          {note}
        </p>
      )}
      {!trade.my_amount && !scheduled && (
        <Button size="large" onClick={onJoin} disabled={!enough}>
          <LogIn aria-hidden="true" className="size-5 shrink-0" />
          {t('card.join')}
        </Button>
      )}
    </li>
  );
}

function JoinForm({ trade, onJoined }: { trade: DemoTradeCard; onJoined: () => void }) {
  const t = useTranslations('trades');
  const demo = useTranslations('demo.trades');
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
    const { data, error: refused } = await supabaseBrowser().rpc('join_demo_trade', {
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
      {loss && (
        <p data-testid="demo-join-loss">{t('join.lossEstimate', { amount: loss.toFixed(6) })}</p>
      )}
      <p className="text-muted-foreground">{demo('final')}</p>
      <p className="text-muted-foreground">{demo('risk')}</p>
      <div className="flex flex-col gap-1">
        <Checkbox
          label={demo('confirm')}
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
 * The manager's open trades in demo: the code box, the cards and joining with the demo
 * balance. A code that came in the address (from the real space) opens its trade at once.
 */
export function DemoTradeBoard({
  cards,
  initialCode,
}: {
  cards: DemoTradeCard[];
  initialCode: string | null;
}) {
  const t = useTranslations('trades');
  const demo = useTranslations('demo.trades');
  const router = useRouter();
  const fromCode = initialCode
    ? cards.find(
        (card) =>
          card.code === normalizeCode(initialCode) && !card.my_amount && card.phase !== 'scheduled',
      )
    : undefined;
  const [selected, setSelected] = useState<DemoTradeCard | null>(fromCode ?? null);
  const [code, setCode] = useState(initialCode ? normalizeCode(initialCode) : '');
  const [codeOutcome, setCodeOutcome] = useState<'notFound' | 'entryClosed' | JoinErrorKey | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [joined, setJoined] = useState(false);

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
    else setSelected(card);
  }

  return (
    <>
      <section
        aria-labelledby="demo-code-title"
        className="flex flex-col gap-3 rounded-2xl bg-card p-4 sm:p-5"
      >
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-tint text-on-tint"
          >
            <KeyRound className="size-5" />
          </span>
          <div className="flex flex-col">
            <h2 id="demo-code-title" className="text-lg font-semibold">
              {t('code.title')}
            </h2>
            <p className="text-sm text-muted-foreground">{t('code.intro')}</p>
          </div>
        </div>
        {fromCode && selected === null && !joined && <Notice title={demo('fromCode')} />}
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
        <form
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
          onSubmit={findCode}
          noValidate
        >
          <div className="sm:flex-1">
            <CodeField
              label={t('code.label')}
              hint={t('code.hint')}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={32}
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
          </div>
          <div className="sm:mb-6">
            <Button type="submit" variant="secondary" busy={busy} className="w-full sm:w-auto">
              <Search aria-hidden="true" className="size-4 shrink-0" />
              {t('code.submit')}
            </Button>
          </div>
        </form>
      </section>

      <section aria-labelledby="demo-open-title" className="flex flex-col gap-3">
        <h2 id="demo-open-title" className="text-lg font-semibold">
          {t('list.title')}
        </h2>
        {joined && <Notice title={demo('done')} />}
        {cards.length === 0 ? (
          <EmptyState icon={Layers} title={t('list.emptyTitle')} text={demo('emptyText')} />
        ) : (
          <ul className="flex flex-col gap-3">
            {cards.map((card) => (
              <Card
                key={card.id}
                trade={card}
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
