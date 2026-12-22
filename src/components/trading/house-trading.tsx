'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Notice, SpaceBadge } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import {
  canOpen,
  type Controls,
  type HouseAction,
  type HouseDesk,
  type HouseSymbol,
  type Market,
  type Quote,
} from '@/lib/house';
import { loadDesk, loadQuote, sendHouse, type Refusal } from '@/lib/house-client';
import { screens } from '@/lib/navigation';

import { HouseBook } from './house-book';
import { BookMoney, BookPrice } from './house-book-parts';
import { HouseTicket } from './house-ticket';
import { MarketView } from './market-view';

function Eligibility({ desk, busy, run }: { desk: HouseDesk } & Controls) {
  const t = useTranslations('trading.house');
  const locale = useLocale() as Locale;
  const d = desk.disclosure;
  const checks = [
    { key: 'kyc', href: '/account/settings/identity', label: t('kyc'), configured: true },
    {
      key: 'quiz',
      href: desk.quiz ? '/academy/quiz/' + desk.quiz : null,
      label: t('quiz'),
      configured: !!desk.quiz,
    },
    { key: 'country', href: null, label: t('country'), configured: desk.countries_set },
    {
      key: 'age',
      href: null,
      label: t('age', { age: desk.min_age ?? '—' }),
      configured: !!desk.min_age,
    },
    { key: 'acknowledgement', href: null, label: t('acknowledgement'), configured: !!d },
  ] as const;
  return (
    <section
      aria-labelledby="house-eligibility"
      className="flex flex-col gap-3 rounded-2xl bg-card p-4"
    >
      <h2 id="house-eligibility" className="text-lg font-semibold">
        {t('eligibility')}
      </h2>
      {desk.eligibility.includes('suspended') && <Notice kind="error" title={t('suspended')} />}
      <ul className="divide-y divide-border wrap-anywhere">
        {checks.map(({ key, href, label, configured }) => {
          const needed = desk.eligibility.includes(key);
          return (
            <li
              key={key}
              className="flex min-h-touch flex-wrap items-center justify-between gap-2 py-2"
            >
              {href && needed ? (
                <Link
                  className="inline-flex min-h-touch items-center font-semibold underline"
                  href={href}
                >
                  {label}
                </Link>
              ) : (
                label
              )}
              <span className="text-sm text-muted-foreground">
                {t(!configured ? 'unconfigured' : needed ? 'needed' : 'done')}
              </span>
            </li>
          );
        })}
      </ul>
      {d ? (
        <details key={d.version} open={!d.accepted_at}>
          <summary className="min-h-touch cursor-pointer font-semibold">
            {t('version', { version: d.version })}
          </summary>
          <p className="mb-4 wrap-anywhere whitespace-pre-wrap">
            {d[locale === 'ar' ? 'body_ar' : 'body_en']}
          </p>
          {d.accepted_at ? (
            <p>
              {t('accepted')} · <LocalTime iso={d.accepted_at} locale={locale} />
            </p>
          ) : (
            <Button disabled={busy} onClick={() => run({ action: 'accept', version: d.version })}>
              {t('accept')}
            </Button>
          )}
        </details>
      ) : (
        <p className="text-muted-foreground">{t('unpublished')}</p>
      )}
      <Link className="inline-flex min-h-touch items-center underline" href={screens.demoTrading}>
        {t('demo')}
      </Link>
    </section>
  );
}

// Each displayed symbol has its own deadline. Hidden tabs drop their quotes and
// never resume with the old ones. Do not let polling reset a ticket being edited.
function useQuote(symbol: HouseSymbol, spread: string | null, active: boolean) {
  const [value, setValue] = useState<{
    spread: string | null;
    quote: Quote;
    deadline: number;
  } | null>(null);
  useEffect(() => {
    if (!active) {
      const reset = setTimeout(() => setValue(null), 0);
      return () => clearTimeout(reset);
    }
    let disposed = false;
    let generation = 0;
    let poll: ReturnType<typeof setTimeout>, expiry: ReturnType<typeof setTimeout>;
    async function update() {
      const current = ++generation;
      const quote = await loadQuote(symbol, spread).catch(() => null);
      if (disposed || current !== generation) return;
      clearTimeout(expiry);
      setValue(quote ? { quote, spread, deadline: Date.now() + quote.ttl } : null);
      if (quote) expiry = setTimeout(() => setValue(null), quote.ttl);
      poll = setTimeout(update, quote ? Math.max(1000, Math.min(10000, quote.ttl / 2)) : 5000);
    }
    function restart() {
      generation++;
      clearTimeout(poll);
      clearTimeout(expiry);
      setValue(null);
      if (!document.hidden) void update();
    }
    if (!document.hidden) void update();
    document.addEventListener('visibilitychange', restart);
    return () => {
      disposed = true;
      clearTimeout(poll);
      clearTimeout(expiry);
      document.removeEventListener('visibilitychange', restart);
    };
  }, [active, spread, symbol]);
  return active && value?.spread === spread ? value : null;
}

function Quotes({ market }: { market: Market }) {
  const t = useTranslations('trading.house');
  const locale = useLocale() as Locale;
  const q = market.quote;
  return (
    <section className="flex flex-col gap-3 rounded-2xl bg-card p-4" data-testid="house-market">
      <div className="flex flex-wrap items-center justify-between gap-2 wrap-anywhere">
        <h2 className="text-lg font-semibold">
          <bdi dir="ltr">{market.symbol}</bdi>
        </h2>
        <span className="text-sm font-semibold">
          {market.reason ? t(`errors.${market.reason}`) : q ? t('ready') : null}
        </span>
      </div>
      {q ? (
        <>
          <p className="text-sm text-muted-foreground">
            {t('quote')} · {t('source', { source: q.source.toUpperCase() })} ·{' '}
            <LocalTime iso={q.at} locale={locale} />
          </p>
          <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {(['bid', 'mid', 'ask'] as const).map((side) => (
              <div key={side} className="wrap-anywhere">
                <dt className="text-sm text-muted-foreground">{t(side)}</dt>
                <dd className="font-semibold">
                  <BookPrice value={q[side]} />
                </dd>
              </div>
            ))}
          </dl>
        </>
      ) : null}
    </section>
  );
}

function combine<T extends { id: number }>(latest: T[], earlier: T[]) {
  const ids = new Set(latest.map((row) => row.id));
  return [...latest, ...earlier.filter((row) => !ids.has(row.id))];
}

export function HouseTrading() {
  const t = useTranslations('trading.house');
  const [desk, setDesk] = useState<HouseDesk | null>(null);
  const [symbol, setSymbol] = useState<HouseSymbol>('BTC/USDT');
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<
    { error: Refusal } | { success: HouseAction['action'] } | null
  >(null);
  const [pending, setPending] = useState<HouseAction | null>(null);
  const [earlier, setEarlier] = useState<Pick<HouseDesk, 'positions' | 'orders'> | null>(null);
  const [exhausted, setExhausted] = useState(false);
  const [more, setMore] = useState(false);
  const serial = useRef(0);
  const account = useRef<string | null>(null);
  const submitting = useRef(false);
  const refresh = useCallback(async () => {
    const id = ++serial.current;
    try {
      const next = await loadDesk();
      if (id !== serial.current) return;
      if (account.current && next.account !== account.current) {
        window.location.reload();
        return;
      }
      account.current = next.account;
      setDesk(next);
      setFailed(false);
    } catch {
      if (id === serial.current) {
        setFailed(true);
        setDesk(null);
        setEarlier(null);
      }
    }
  }, []);
  useEffect(() => {
    const visible = () => {
      if (!document.hidden) void refresh();
    };
    const first = setTimeout(() => void refresh(), 0);
    const timer = setInterval(visible, 15000);
    document.addEventListener('visibilitychange', visible);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [refresh]);
  function active(key: HouseSymbol) {
    const m = desk?.markets.find((row) => row.symbol === key);
    return (
      !!m &&
      ((key === symbol && m.enabled && m.reason !== 'feature_closed') ||
        !!desk?.positions.some((p) => p.symbol === key && p.status === 'open'))
    );
  }
  const btc = useQuote(
    'BTC/USDT',
    desk?.markets.find((m) => m.symbol === 'BTC/USDT')?.spread_percent ?? null,
    active('BTC/USDT'),
  );
  const eth = useQuote(
    'ETH/USDT',
    desk?.markets.find((m) => m.symbol === 'ETH/USDT')?.spread_percent ?? null,
    active('ETH/USDT'),
  );
  const prices = { 'BTC/USDT': btc, 'ETH/USDT': eth };

  async function run(action: HouseAction) {
    if (submitting.current) return false;
    if ((action.action === 'open' || action.action === 'order') && action !== pending) {
      const current = prices[action.symbol];
      if (!current || Date.now() >= current.deadline) {
        setResult({ error: 'price_unavailable' });
        return false;
      }
    }
    submitting.current = true;
    setBusy(true);
    setResult(null);
    try {
      if (!desk) return false;
      const error = await sendHouse(action, desk.account).catch(() => 'failed' as const);
      setPending(error === 'uncertain' ? action : null);
      setResult(error ? { error } : { success: action.action });
      await refresh();
      return !error;
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  const markets =
    desk?.markets.map((m) => ({ ...m, quote: prices[m.symbol]?.quote ?? null })) ?? [];
  const market = markets.find((row) => row.symbol === symbol);
  const positions = combine(desk?.positions ?? [], earlier?.positions ?? []);
  const orders = combine(desk?.orders ?? [], earlier?.orders ?? []);
  const history = earlier ?? desk;
  const closed = history?.positions.filter((p) => p.status === 'closed') ?? [];
  const ended = history?.orders.filter((o) => o.status !== 'pending') ?? [];
  async function older() {
    setMore(true);
    try {
      const page = await loadDesk({
        p_before_position: closed.at(-1)?.id ?? 0,
        p_before_order: ended.at(-1)?.id ?? 0,
      });
      if (page.account !== account.current) return;
      setExhausted(page.positions.length < 25 && page.orders.length < 25);
      setEarlier((previous) => ({
        positions: combine(previous?.positions ?? [], page.positions),
        orders: combine(previous?.orders ?? [], page.orders),
      }));
    } catch {
      setResult({ error: 'failed' });
    } finally {
      setMore(false);
    }
  }
  const controls = { busy: busy || !!pending, run };
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <SpaceBadge>{t('real')}</SpaceBadge>
          <h2 className="font-semibold">{t('title')}</h2>
          <Button className="ms-auto" variant="secondary" disabled={busy} onClick={refresh}>
            {t('refresh')}
          </Button>
        </div>
        <p className="font-semibold">{t('conflict')}</p>
        <Link
          href="/trading-rules"
          className="inline-flex min-h-touch items-center self-start underline"
        >
          {t('rules')}
        </Link>
      </header>
      {failed && <Notice kind="error" title={t('loadError')} />}
      {desk ? (
        <dl className="grid grid-cols-2 gap-3 rounded-2xl bg-card p-4">
          {(['available', 'held'] as const).map((key) => (
            <div key={key} className="min-w-0 wrap-anywhere">
              <dt className="text-sm text-muted-foreground">{t(key)}</dt>
              <dd className="text-lg font-semibold">
                <BookMoney value={desk[key]} />
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        !failed && <p role="status">{t('loading')}</p>
      )}
      <div className="flex flex-col gap-2">
        <p className="text-sm text-muted-foreground">{t('indicative')}</p>
        <MarketView symbol={symbol} onSymbolChange={setSymbol} />
      </div>
      {market && <Quotes market={market} />}
      {result &&
        ('success' in result ? (
          <Notice title={t(`success.${result.success}`)} />
        ) : (
          result.error !== 'uncertain' && (
            <Notice kind="error" title={t(`errors.${result.error}`)} />
          )
        ))}
      {pending && (
        <Notice kind="error" title={t('uncertain')}>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button busy={busy} onClick={() => run(pending)}>
              {t('retry')}
            </Button>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setPending(null);
                setResult(null);
              }}
            >
              {t('reviewed')}
            </Button>
          </div>
        </Notice>
      )}
      {desk && market && (
        <>
          {active(symbol) && !market.quote && <Notice title={t('errors.price_unavailable')} />}
          <div className="grid min-w-0 grid-cols-1 items-start gap-6 lg:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-5">
              {canOpen(market, desk) && (
                <HouseTicket
                  key={market.symbol}
                  market={market}
                  available={desk.available}
                  {...controls}
                />
              )}
              <Eligibility desk={desk} {...controls} />
            </div>
            <div className="flex min-w-0 flex-col gap-3">
              <HouseBook markets={markets} positions={positions} orders={orders} {...controls} />
              {!exhausted && (closed.length >= 25 || ended.length >= 25) && (
                <Button variant="secondary" busy={more} onClick={older}>
                  {t('more')}
                </Button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
