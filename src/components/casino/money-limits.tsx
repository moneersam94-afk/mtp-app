'use client';

import { Coins } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { CodeField } from '@/components/ui/field';
import { LocalTime, formatLocalTime } from '@/components/wallet/local-time';
import { useRouter } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { MONEY_LIMIT_KINDS, isMoneyAmount, type MoneyLimitKind } from '@/lib/casino/real';
import { chipsText } from '@/lib/casino/roll';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { useDurationLabel } from './use-duration-label';

/** One row of get_my_casino_money_limits. */
export type MoneyLimit = {
  kind: string;
  amount: string | null;
  used: string;
  period_started_at: string;
  pending_amount: string | null;
  pending_at: string | null;
  pending_removal: boolean;
};

function LimitRow({ kind, row }: { kind: MoneyLimitKind; row: MoneyLimit | undefined }) {
  const t = useTranslations('casino.real.limits');
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  // One request id per value asked for, so a retry of the same change is applied once.
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const invalid = value.trim() !== '' && !isMoneyAmount(value);

  async function save(next: string | null) {
    if (busy) return;
    setBusy(true);
    setProblem(false);
    setSaved(null);
    const key = String(next);
    if (attempt.current?.key !== key) attempt.current = { key, id: crypto.randomUUID() };
    const { data, error } = await supabaseBrowser().rpc('set_my_casino_money_limit', {
      p_kind: kind,
      // The generated type leaves out null (remove the limit); the function accepts it.
      p_amount: next as string,
      p_request_id: attempt.current.id,
    });
    setBusy(false);
    if (error) {
      setProblem(true);
      return;
    }
    attempt.current = null;
    setValue('');
    const effective = typeof data === 'string' ? data : null;
    setSaved(
      effective && new Date(effective).getTime() > Date.now() + 60_000
        ? t('savedLater', { date: formatLocalTime(effective, locale) })
        : t('saved'),
    );
    router.refresh();
  }

  return (
    <li
      data-testid={`money-limit-${kind}`}
      className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0"
    >
      <h3 className="font-semibold">{t(`kinds.${kind}`)}</h3>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col">
          <dt className="text-sm text-muted-foreground">{t('current')}</dt>
          <dd className="font-semibold wrap-anywhere tabular-nums">
            {row?.amount ? (
              <>
                <bdi dir="ltr">{chipsText(row.amount)}</bdi> {t('unit')}
              </>
            ) : (
              t('none')
            )}
          </dd>
        </div>
        <div className="flex min-w-0 flex-col">
          <dt className="text-sm text-muted-foreground">{t('used')}</dt>
          <dd className="font-semibold wrap-anywhere tabular-nums">
            <bdi dir="ltr">{chipsText(row?.used ?? '0')}</bdi> {t('unit')}
          </dd>
        </div>
      </dl>
      {row?.period_started_at && (
        <p className="text-sm text-muted-foreground">
          {t.rich('since', {
            date: () => <LocalTime iso={row.period_started_at} locale={locale} />,
          })}
        </p>
      )}
      {row?.pending_at && (row.pending_removal || row.pending_amount) && (
        <p className="text-sm text-muted-foreground">
          {row.pending_removal
            ? t.rich('pendingRemoval', {
                date: () => <LocalTime iso={row.pending_at as string} locale={locale} />,
              })
            : t.rich('pendingTo', {
                amount: chipsText(row.pending_amount as string),
                date: () => <LocalTime iso={row.pending_at as string} locale={locale} />,
              })}
        </p>
      )}
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (value.trim() !== '' && !invalid) void save(value.trim());
        }}
      >
        <CodeField
          label={t('amount')}
          hint={t('amountHint')}
          inputMode="decimal"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          {...(invalid && { error: t('amountError') })}
        />
        {problem && <Notice kind="error" title={t('error')} />}
        {saved && <Notice title={saved} />}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" busy={busy} disabled={value.trim() === '' || invalid}>
            {t('save')}
          </Button>
          {row?.amount && (
            <Button variant="secondary" busy={busy} onClick={() => void save(null)}>
              {t('remove')}
            </Button>
          )}
        </div>
      </form>
    </li>
  );
}

/** The person's own limits on money moved in and on net loss (rules §7.1), per UTC day, week and month. */
export function MoneyLimits({ limits, raiseWait }: { limits: MoneyLimit[]; raiseWait: string }) {
  const t = useTranslations('casino.real.limits');
  const duration = useDurationLabel();
  return (
    <section
      aria-labelledby="money-limits-title"
      data-testid="money-limits"
      className="flex flex-col gap-4 rounded-2xl bg-card p-4 sm:p-5"
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-gold"
        >
          <Coins className="size-5" />
        </span>
        <h2 id="money-limits-title" className="text-lg font-semibold">
          {t('title')}
        </h2>
      </div>
      <p className="text-muted-foreground">{t('intro', { wait: duration.iso(raiseWait) })}</p>
      <p className="text-sm text-muted-foreground">{t('periodsNote')}</p>
      <ul className="divide-y">
        {MONEY_LIMIT_KINDS.map((kind) => (
          <LimitRow key={kind} kind={kind} row={limits.find((row) => row.kind === kind)} />
        ))}
      </ul>
    </section>
  );
}
