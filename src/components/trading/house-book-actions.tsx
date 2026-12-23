'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { ChoiceGroup, CodeField, Radio } from '@/components/ui/field';
import { ConfirmDialog, Sheet } from '@/components/ui/overlay';
import type { Controls, HouseOrder, HousePosition, Quote } from '@/lib/house';

import { positionEstimate, validLevel, validPercentage } from './house-book-math';
import { BookMoney, BookPrice } from './house-book-parts';

export function ClosePosition({
  position,
  quote,
  busy,
  run,
}: Controls & { position: HousePosition; quote: Quote | null }) {
  const t = useTranslations('trading.house.book');
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<'full' | 'partial'>('full');
  const [percent, setPercent] = useState('');
  const [invalid, setInvalid] = useState(false);
  const estimate = positionEstimate(position, quote);

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const fraction = kind === 'full' ? '100' : percent.trim();
    if (kind === 'partial' && !validPercentage(fraction)) {
      setInvalid(true);
      return;
    }
    setOpen(false);
    const done = await run({
      action: 'close',
      symbol: position.symbol,
      position: position.id,
      percent: fraction,
      requestId: crypto.randomUUID(),
    });
    if (done) {
      setKind('full');
      setPercent('');
      setInvalid(false);
    }
  }

  return (
    <Sheet
      open={open}
      onOpenChange={setOpen}
      trigger={<Button disabled={busy}>{t('closePosition')}</Button>}
      title={t('closePosition')}
      description={t('closeDescription')}
      closeLabel={t('dismiss')}
    >
      <form className="flex flex-col gap-4" noValidate onSubmit={confirm}>
        <div className="rounded-xl bg-muted p-3">
          <p className="font-semibold">
            <bdi dir="ltr">{position.symbol}</bdi> ·{' '}
            {t('positionNumber', { id: String(position.id) })}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('remainingMargin')} <BookMoney value={position.margin} />
          </p>
          {estimate && (
            <p className="text-sm text-muted-foreground">
              {t('estimatedClosePrice')} <BookPrice value={estimate.price} />
            </p>
          )}
        </div>
        {!quote && <Notice title={t('quoteUnavailable')}>{t('retryClose')}</Notice>}
        <ChoiceGroup legend={t('closeAmount')}>
          <Radio
            label={t('fullClose')}
            name="house-close-kind"
            checked={kind === 'full'}
            onChange={() => {
              setKind('full');
              setInvalid(false);
            }}
          />
          <Radio
            label={t('partialClose')}
            name="house-close-kind"
            checked={kind === 'partial'}
            onChange={() => setKind('partial')}
          />
        </ChoiceGroup>
        {kind === 'partial' && (
          <CodeField
            label={t('closePercent')}
            hint={t('percentHint')}
            {...(invalid && { error: t('invalidPercent') })}
            inputMode="decimal"
            value={percent}
            onChange={(event) => {
              setPercent(event.target.value);
              setInvalid(false);
            }}
          />
        )}
        <Button type="submit" variant="destructive" disabled={busy}>
          {t('confirmClose')}
        </Button>
      </form>
    </Sheet>
  );
}

export function PositionLevels({ position, busy, run }: Controls & { position: HousePosition }) {
  const t = useTranslations('trading.house.book');
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<{ stopLoss: string; takeProfit: string } | null>(null);
  const [invalid, setInvalid] = useState(false);
  const stopLoss = draft?.stopLoss ?? position.stop_loss ?? '';
  const takeProfit = draft?.takeProfit ?? position.take_profit ?? '';

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const sl = stopLoss.trim();
    const tp = takeProfit.trim();
    if (!validLevel(sl) || !validLevel(tp)) {
      setInvalid(true);
      return;
    }
    setOpen(false);
    const done = await run({
      action: 'levels',
      position: position.id,
      stopLoss: sl || null,
      takeProfit: tp || null,
    });
    if (done) setDraft(null);
  }

  return (
    <Sheet
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button variant="secondary" disabled={busy}>
          {t('manageLevels')}
        </Button>
      }
      title={t('manageLevels')}
      description={t('levelsDescription')}
      closeLabel={t('dismiss')}
    >
      <form className="flex flex-col gap-4" noValidate onSubmit={save}>
        <CodeField
          label={t('stopLoss')}
          inputMode="decimal"
          value={stopLoss}
          {...(invalid && !validLevel(stopLoss.trim()) && { error: t('invalidLevel') })}
          onChange={(event) => {
            setDraft({ stopLoss: event.target.value, takeProfit });
            setInvalid(false);
          }}
        />
        <CodeField
          label={t('takeProfit')}
          inputMode="decimal"
          value={takeProfit}
          {...(invalid && !validLevel(takeProfit.trim()) && { error: t('invalidLevel') })}
          onChange={(event) => {
            setDraft({ stopLoss, takeProfit: event.target.value });
            setInvalid(false);
          }}
        />
        <Button type="submit" disabled={busy}>
          {t('saveLevels')}
        </Button>
      </form>
    </Sheet>
  );
}

export function CancelOrder({ order, busy, run }: Controls & { order: HouseOrder }) {
  const t = useTranslations('trading.house.book');
  return (
    <ConfirmDialog
      trigger={
        <Button variant="secondary" disabled={busy}>
          {t('cancelOrder')}
        </Button>
      }
      title={t('cancelOrder')}
      text={t('cancelDescription')}
      cancelLabel={t('keepOrder')}
      confirmLabel={t('cancelOrder')}
      onConfirm={() => {
        if (!busy) void run({ action: 'cancel', order: order.id });
      }}
    />
  );
}
