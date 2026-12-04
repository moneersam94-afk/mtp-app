'use client';

import { Layers } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Amount } from '@/components/ui/amount';
import { Button } from '@/components/ui/button';
import { buttonStyles } from '@/components/ui/button-styles';
import { EmptyState, Notice, Tag } from '@/components/ui/display';
import { Checkbox, CodeField } from '@/components/ui/field';
import { Row } from '@/components/ui/list';
import { Sheet } from '@/components/ui/overlay';
import { CopyText } from '@/components/wallet/copy-text';
import { LocalTime } from '@/components/wallet/local-time';
import { Link, useRouter } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { parseUsdt } from '@/lib/money';
import { screens } from '@/lib/navigation';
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

function Card({
  trade,
  canJoin,
  onJoin,
}: {
  trade: TradeCard;
  canJoin: boolean;
  onJoin: () => void;
}) {
  const t = useTranslations('trades.card');
  const locale = useLocale() as Locale;
  const scheduled = trade.phase === 'scheduled';
  const note = (locale === 'ar' ? trade.note_ar : trade.note_en) ?? trade.note_ar ?? trade.note_en;
  const allowed = trade.my_allowed ? parseUsdt(trade.my_allowed) : null;
  const enough = allowed !== null && allowed.gte(trade.min_per_user);

  return (
    <li
      data-testid="trade-card"
      data-code={trade.code}
      className="flex flex-col gap-2 rounded-xl bg-card p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold">
          <bdi dir="ltr">{trade.instrument}</bdi>
        </h3>
        {scheduled && <Tag>{t('scheduled')}</Tag>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          {t('code')}:{' '}
          <bdi dir="ltr" className="font-semibold">
            {trade.code}
          </bdi>
        </span>
        <CopyText value={trade.code} label={t('copy')} done={t('copied')} />
      </div>
      <div className="divide-y">
        <Row label={scheduled ? t('opensIn') : t('closesIn')}>
          <TimeLeft target={scheduled ? trade.entry_opens_at : trade.entry_closes_at} />
        </Row>
        <Row label={t('closesAt')}>
          <LocalTime iso={trade.entry_closes_at} locale={locale} />
        </Row>
        <Row label={t('remaining')}>
          <Amount value={parseUsdt(trade.remaining)} precision="short" />
        </Row>
        <Row label={t('perUser')}>
          <bdi dir="ltr" className="tabular-nums">
            <Amount value={parseUsdt(trade.min_per_user)} precision="short" />
            {' – '}
            <Amount value={parseUsdt(trade.max_per_user)} precision="short" />
          </bdi>
        </Row>
        <Row label={t('stopLoss')}>
          <bdi dir="ltr" className="tabular-nums" data-testid="card-stop-loss">
            {trade.stop_loss_level}
          </bdi>
        </Row>
        <Row label={t('maxLoss')}>
          <span data-testid="card-max-loss">
            {t('maxLossValue', { percent: trade.max_loss_percent })}
          </span>
        </Row>
        {trade.my_amount ? (
          <Row label={t('joined')}>
            <span data-testid="card-joined">
              <Amount value={parseUsdt(trade.my_amount)} />
            </span>
          </Row>
        ) : (
          allowed && (
            <Row label={t('yourMax')}>
              <span data-testid="card-allowed">
                <Amount value={allowed} />
              </span>
            </Row>
          )
        )}
      </div>
      {(trade.allow_auto || trade.quota_exempt) && (
        <div className="flex flex-wrap gap-2">
          {trade.allow_auto && <Tag>{t('auto')}</Tag>}
          {trade.quota_exempt && <Tag>{t('exempt')}</Tag>}
        </div>
      )}
      {note && (
        <p className="text-muted-foreground">
          <span className="font-semibold text-foreground">{t('note')}: </span>
          {note}
        </p>
      )}
      {!trade.my_amount && !scheduled && (
        <div>
          <Button onClick={onJoin} disabled={!canJoin || !enough}>
            {t('join')}
          </Button>
        </div>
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
  const router = useRouter();
  const [selected, setSelected] = useState<TradeCard | null>(null);
  const [code, setCode] = useState('');
  const [codeOutcome, setCodeOutcome] = useState<'notFound' | 'entryClosed' | JoinErrorKey | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [joined, setJoined] = useState(false);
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
    else setSelected(card);
  }

  return (
    <>
      <section aria-labelledby="code-title" className="flex flex-col gap-3">
        <h2 id="code-title" className="text-lg font-semibold">
          {t('code.title')}
        </h2>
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
            <Button type="submit" variant="secondary" busy={busy}>
              {t('code.submit')}
            </Button>
          </div>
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
          <ul className="flex flex-col gap-3">
            {cards.map((card) => (
              <Card
                key={card.id}
                trade={card}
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
