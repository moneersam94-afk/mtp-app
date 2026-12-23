import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

import {
  HouseConfigForm,
  HouseDisclosureForm,
  HouseInstrumentForm,
  HouseMaintenanceCancel,
  HouseMaintenanceForm,
  HouseReserveForm,
  HouseSettingsForm,
  HouseSwitchesForm,
} from '@/components/admin/house-actions';
import { Notice, Tag } from '@/components/ui/display';
import { Group, Row } from '@/components/ui/list';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import { loadHouseAdmin, type HousePosition } from '@/lib/admin/house';
import { decimalText } from '@/lib/admin/house-settings';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/house'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('house.title') };
}

type CloseReason = 'manual' | 'stop_loss' | 'take_profit' | 'stop_out';
type AlertKind = 'exposure' | 'total_exposure' | 'solvency' | 'reserve';
type CheckProblem = 'unrealised' | 'reserve_negative' | 'segregation';

/** A number from the database, left to right in both languages. */
const N = ({ value }: { value: string | null | undefined }) => (
  <bdi dir="ltr" className="tabular-nums">
    {decimalText(value)}
  </bdi>
);

function Card({
  id,
  title,
  intro,
  children,
}: {
  id: string;
  title: string;
  intro?: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4 rounded-2xl bg-card p-5">
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      {intro && <p className="text-muted-foreground">{intro}</p>}
      {children}
    </section>
  );
}

// Personal trading with real money, the house as counterparty (step 5b-6): the house's state,
// its money and book, the switches, the values, and every position. Each change goes through a
// database function that checks house.manage and a fresh code again.
export default async function Page({ params }: PageProps<'/[locale]/admin/house'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin.house' });
  const { admin, auth } = await getMessages();
  const { overview, setup, open, closed, actions, settings, failed } = await loadHouseAdmin();

  if (failed || !overview || !setup) {
    return (
      <>
        <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">{t('title')}</h1>
        <Notice kind="error" title={t('loadFailed')} />
      </>
    );
  }
  const onOff = (on: boolean) => (on ? t('on') : t('off'));
  const symbols = setup.instruments.map((i) => i.symbol);
  const positions = (rows: HousePosition[], empty: string) =>
    rows.length === 0 ? (
      <p className="text-muted-foreground">{empty}</p>
    ) : (
      <div className="divide-y">
        {rows.map((p) => (
          <Link
            key={p.id}
            href={`/admin/house/positions/${p.id}`}
            className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 hover:bg-muted"
          >
            <span>
              <bdi dir="ltr">
                #{p.id} {p.symbol}
              </bdi>{' '}
              · {t(`side.${p.side as 'buy' | 'sell'}`)} ×{p.leverage} ·{' '}
              <bdi dir="ltr">{p.username ?? '—'}</bdi>
            </span>
            <span className="text-sm text-muted-foreground">
              {t('margin')} <N value={p.margin} /> · {t('entry')} <N value={p.entry_price} />
              {p.status !== 'open' && (
                <>
                  {' '}
                  · {t(`closeReason.${(p.close_reason ?? 'manual') as CloseReason}`)} ·{' '}
                  {t('result')} <N value={p.result} />
                </>
              )}
            </span>
          </Link>
        ))}
      </div>
    );

  return (
    <>
      <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">{t('title')}</h1>
      <p className="text-muted-foreground">{t('intro')}</p>

      {overview.missing.length > 0 && (
        <Notice kind="error" title={t('missing')}>
          <bdi dir="ltr">{overview.missing.join(', ')}</bdi>
        </Notice>
      )}
      {overview.alerts.length > 0 && (
        <Notice kind="error" title={t('alertsTitle')}>
          <ul className="list-disc ps-5">
            {overview.alerts.map((a) => (
              <li key={`${a.kind}-${a.symbol ?? ''}`}>
                {t(`alertLevel.${a.level as 'warning' | 'limit' | 'kill'}`)}:{' '}
                {t(`alertKind.${a.kind as AlertKind}`, { instrument: a.symbol ?? '' })} —{' '}
                <LocalTime iso={a.started_at} locale={locale} />
              </li>
            ))}
          </ul>
        </Notice>
      )}

      <Group title={t('state.title')}>
        <Row label={t('state.master')}>{onOff(overview.master_on)}</Row>
        <Row label={t('state.kill')} {...(overview.global_kill && { note: t('state.globalKill') })}>
          {onOff(overview.kill_on || overview.global_kill)}
        </Row>
        <Row label={t('state.reduceOnly')}>
          {onOff(overview.reduce_only)}
          {overview.reduce_only_symbols.map((s) => (
            <Tag key={s}>
              <bdi dir="ltr">{s}</bdi>
            </Tag>
          ))}
        </Row>
        <Row label={t('state.autoReduceOnly')} note={t('state.autoReduceOnlyNote')}>
          {onOff(overview.auto_reduce_only)}
          {overview.auto_reduce_only_symbols.map((s) => (
            <Tag key={s}>
              <bdi dir="ltr">{s}</bdi>
            </Tag>
          ))}
        </Row>
        <Row label={t('state.maintenance')}>{onOff(overview.maintenance_now)}</Row>
        <Row label={t('state.counts')}>
          {t('state.countsValue', {
            positions: overview.open_positions,
            orders: overview.pending_orders,
          })}
        </Row>
        <Row label={t('state.disclosure')}>
          {overview.disclosure ? (
            <>
              v{overview.disclosure.version} ·{' '}
              <LocalTime iso={overview.disclosure.published_at} locale={locale} />
            </>
          ) : (
            t('state.none')
          )}
        </Row>
      </Group>

      <Group title={t('money.title')}>
        <Row label={t('money.reserve')} note={t('money.reserveNote')}>
          <N value={overview.reserve} />
        </Row>
        <Row label={t('money.ownerCapital')}>
          <N value={overview.owner_capital} />
        </Row>
        <Row label={t('money.unrealised')} note={t('money.unrealisedNote')}>
          <N value={overview.unrealised} />
        </Row>
        <Row label={t('money.stress')} note={t('money.stressNote')}>
          {overview.stress_loss === null ? t('state.none') : <N value={overview.stress_loss} />}
        </Row>
        <Row label={t('money.totalExposure')}>
          <N value={overview.total_exposure} />
        </Row>
        <Row label={t('money.lastCheck')}>
          {overview.last_check ? (
            <span>
              <bdi dir="ltr">{overview.last_check.day}</bdi> ·{' '}
              {overview.last_check.problems.length === 0
                ? t('money.checkClean')
                : overview.last_check.problems
                    .map((p) => t(`checkProblem.${p as CheckProblem}`))
                    .join('، ')}
            </span>
          ) : (
            t('state.none')
          )}
        </Row>
      </Group>

      <Group title={t('book.title')}>
        {overview.book.length === 0 ? (
          <p className="py-3 text-muted-foreground">{t('book.empty')}</p>
        ) : (
          overview.book.map((line) => (
            <Row
              key={line.symbol}
              label={line.symbol}
              note={t('book.note', { price: decimalText(line.price), cap: decimalText(line.cap) })}
            >
              <span className="text-end">
                {t('book.net')} <N value={line.net} /> · {t('book.exposure')}{' '}
                <N value={line.exposure} /> · {t('book.stressed')} <N value={line.stressed} />
              </span>
            </Row>
          ))
        )}
      </Group>

      <Group title={t('markets.title')}>
        {overview.markets.map((m) => (
          <Row
            key={m.symbol}
            label={m.symbol}
            {...(m.problem && { note: t('markets.problem', { problem: m.problem }) })}
          >
            <N value={m.agreed_price} />
          </Row>
        ))}
        {overview.outages.map((o) => (
          <Row
            key={`${o.symbol}-${o.started_at}`}
            label={t('markets.outage', { instrument: o.symbol })}
          >
            <bdi dir="ltr">{o.problem}</bdi> · <LocalTime iso={o.started_at} locale={locale} />
          </Row>
        ))}
      </Group>

      <Card id="house-open" title={t('positions.open')}>
        {positions(open, t('positions.none'))}
      </Card>
      <Card id="house-closed" title={t('positions.closed')} intro={t('positions.closedIntro')}>
        {positions(closed, t('positions.none'))}
      </Card>

      <NextIntlClientProvider messages={{ admin, auth }}>
        <Card id="house-switches" title={t('switches.title')} intro={t('switches.intro')}>
          <HouseSwitchesForm symbols={symbols} />
        </Card>
        <Card id="house-reserve" title={t('reserve.title')} intro={t('reserve.intro')}>
          <HouseReserveForm />
        </Card>
        <Card id="house-settings" title={t('settings.title')} intro={t('settings.intro')}>
          <HouseSettingsForm settings={settings} />
        </Card>
        <Card id="house-instruments" title={t('instruments.title')} intro={t('instruments.intro')}>
          {setup.instruments.map((instrument) => (
            <div
              key={instrument.symbol}
              className="flex flex-col gap-3 border-t border-border pt-4"
            >
              <h3 className="font-semibold">
                <bdi dir="ltr">{instrument.symbol}</bdi>
              </h3>
              <HouseInstrumentForm instrument={instrument} />
            </div>
          ))}
        </Card>
        <Card id="house-config" title={t('config.title')} intro={t('config.intro')}>
          <HouseConfigForm secondSource={setup.second_source} quizId={setup.quiz_id} />
        </Card>
        <Card id="house-maintenance" title={t('maintenance.title')} intro={t('maintenance.intro')}>
          {setup.maintenance.map((w) => (
            <div key={w.id} className="flex flex-col gap-3 border-b border-border pb-4">
              <p>
                <LocalTime iso={w.starts_at} locale={locale} /> →{' '}
                <LocalTime iso={w.ends_at} locale={locale} /> · {w.reason}
              </p>
              <HouseMaintenanceCancel id={w.id} />
            </div>
          ))}
          <HouseMaintenanceForm />
        </Card>
        <Card id="house-disclosure" title={t('disclosure.title')} intro={t('disclosure.intro')}>
          <HouseDisclosureForm />
        </Card>
      </NextIntlClientProvider>

      <Card id="house-actions" title={t('actions.title')} intro={t('actions.intro')}>
        {actions.length === 0 ? (
          <p className="text-muted-foreground">{t('positions.none')}</p>
        ) : (
          <ul className="divide-y">
            {actions.map((a) => (
              <li key={a.id} className="flex flex-wrap justify-between gap-x-4 py-2">
                <span>
                  <bdi dir="ltr">{a.action}</bdi>
                  {a.symbol && (
                    <>
                      {' '}
                      · <bdi dir="ltr">{a.symbol}</bdi>
                    </>
                  )}{' '}
                  · {a.actor ? a.reason : t('actions.engine')}
                </span>
                <span className="text-sm text-muted-foreground">
                  <LocalTime iso={a.created_at} locale={locale} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
