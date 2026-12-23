import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

import {
  CasinoGameForm,
  CasinoKillForm,
  CasinoSettingsForm,
  CasinoWheelAddForm,
  CasinoWheelSwitchForm,
} from '@/components/admin/casino-actions';
import { Notice, Tag } from '@/components/ui/display';
import { Group, Row } from '@/components/ui/list';
import { ScrollRegion } from '@/components/ui/scroll-region';
import { LocalTime } from '@/components/wallet/local-time';
import { loadCasinoAdmin, type CasinoStat } from '@/lib/admin/casino';
import { casinoSettingName } from '@/lib/admin/casino-settings';
import { decimalText, settingText } from '@/lib/admin/house-settings';
import { TradingDecimal as D } from '@/lib/money/trading';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/casino'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('casino.title') };
}

type GameKey = 'roll' | 'rise' | 'wheel';
type ActionKind =
  'kill_on' | 'kill_off' | 'game_on' | 'game_off' | 'wheel_add' | 'wheel_on' | 'wheel_off';
const PERIODS = ['today', 'month', 'all'] as const;

/** A number from the database, left to right in both languages. */
const N = ({ value, suffix = '' }: { value: string | null | undefined; suffix?: string }) => (
  <bdi dir="ltr" className="tabular-nums">
    {decimalText(value)}
    {value ? suffix : ''}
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

// The demo casino (step 5c-6): its switches, games, wheel tables, demo numbers and values. Each
// change goes through a database function that checks casino.manage and a fresh code again.
export default async function Page({ params }: PageProps<'/[locale]/admin/casino'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin.casino' });
  const { admin, auth } = await getMessages();
  const { state, games, tables, stats, actions, groups, failed } = await loadCasinoAdmin();

  if (failed || !state) {
    return (
      <>
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <Notice kind="error" title={t('loadFailed')} />
      </>
    );
  }

  const onOff = (on: boolean) => (on ? t('on') : t('off'));
  const gameName = (key: string) => t(`games.names.${key as GameKey}`);
  const settingLabel = (key: string) => {
    const name = casinoSettingName(key);
    return t.has(`settings.items.${name}.label` as 'settings.title')
      ? t(`settings.items.${name}.label` as 'settings.title')
      : key;
  };
  const edge = groups
    .flatMap((group) => group.settings)
    .find((s) => s.key === 'casino.house_edge_percent');
  const edgeText = edge ? settingText(edge) : '';
  const expected = edgeText ? new D(100).minus(edgeText).toString() : null;
  const statsOf = (period: string): CasinoStat[] => stats.filter((row) => row.period === period);

  return (
    <>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <p className="text-muted-foreground">{t('intro')}</p>

      {state.missing_demo.length > 0 && (
        <Notice kind="error" title={t('missing')}>
          <ul className="list-disc ps-5">
            {state.missing_demo.map((key) => (
              <li key={key}>{settingLabel(key)}</li>
            ))}
          </ul>
        </Notice>
      )}

      <Group title={t('state.title')}>
        <Row label={t('state.kill')} note={t('state.killNote')}>
          {onOff(state.kill_on)}
        </Row>
        <Row label={t('state.global')} note={t('state.globalNote')}>
          {onOff(state.global_kill_on)}
        </Row>
      </Group>

      <NextIntlClientProvider messages={{ admin, auth }}>
        <Card id="casino-kill" title={t('state.kill')}>
          <CasinoKillForm on={state.kill_on} />
        </Card>

        <Card id="casino-games" title={t('games.title')} intro={t('games.intro')}>
          {games.map((game) => (
            <div key={game.key} className="flex flex-col gap-3 border-t border-border pt-4">
              <h3 className="flex flex-wrap items-center gap-2 font-semibold">
                {gameName(game.key)} <Tag>{onOff(game.enabled)}</Tag>
              </h3>
              <CasinoGameForm game={game.key} enabled={game.enabled} />
            </div>
          ))}
        </Card>
      </NextIntlClientProvider>

      <Card id="casino-stats" title={t('stats.title')} intro={t('stats.intro')}>
        {PERIODS.map((period) => (
          <div key={period} className="flex flex-col gap-2">
            <h3 className="font-semibold">{t(`stats.periods.${period}`)}</h3>
            <ScrollRegion label={t(`stats.periods.${period}`)}>
              <table className="w-full text-start" data-testid={`casino-stats-${period}`}>
                <thead>
                  <tr className="text-sm text-muted-foreground">
                    <th scope="col" className="py-2 pe-4 text-start font-normal">
                      {t('stats.game')}
                    </th>
                    {(
                      [
                        'rounds',
                        'players',
                        'bets',
                        'paid',
                        'houseNet',
                        'actual',
                        'expected',
                      ] as const
                    ).map((column) => (
                      <th key={column} scope="col" className="px-2 py-2 text-end font-normal">
                        {t(`stats.${column}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {statsOf(period).map((row) => (
                    <tr key={row.game}>
                      <th scope="row" className="py-2 pe-4 text-start font-normal">
                        {gameName(row.game)}
                      </th>
                      <td className="px-2 py-2 text-end">
                        <N value={String(row.rounds)} />
                      </td>
                      <td className="px-2 py-2 text-end">
                        <N value={String(row.players)} />
                      </td>
                      <td className="px-2 py-2 text-end">
                        <N value={row.bet_total} />
                      </td>
                      <td className="px-2 py-2 text-end">
                        <N value={row.paid_total} />
                      </td>
                      <td className="px-2 py-2 text-end">
                        <N value={row.house_net} />
                      </td>
                      <td className="px-2 py-2 text-end">
                        <N value={row.rtp_percent} suffix="%" />
                      </td>
                      <td className="px-2 py-2 text-end">
                        <N value={expected} suffix="%" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollRegion>
          </div>
        ))}
      </Card>

      <NextIntlClientProvider messages={{ admin, auth }}>
        <Card id="casino-wheel" title={t('wheel.title')} intro={t('wheel.intro')}>
          {tables.length === 0 ? (
            <p className="text-muted-foreground">{t('wheel.none')}</p>
          ) : (
            <ul className="flex flex-col gap-4">
              {tables.map((table) => (
                <li
                  key={table.id}
                  data-testid="casino-wheel-table"
                  className="flex flex-col gap-3 border-t border-border pt-4"
                >
                  <h3 className="flex flex-wrap items-center gap-2 font-semibold">
                    {t('wheel.table', { id: table.id })}{' '}
                    <Tag>{table.active ? t('wheel.on') : t('wheel.off')}</Tag>
                  </h3>
                  <p>
                    {t('wheel.segments')}:{' '}
                    <bdi dir="ltr" className="tabular-nums">
                      {table.segments.map((m) => `×${m}`).join(', ')}
                    </bdi>
                  </p>
                  <p>
                    {t('wheel.winChance')}: <N value={table.win_chance} suffix="%" />
                  </p>
                  {table.usable && <p className="text-muted-foreground">{t('wheel.usable')}</p>}
                  {table.active && !table.usable && (
                    <Notice kind="error" title={t('wheel.unusable')} />
                  )}
                  <CasinoWheelSwitchForm table={table.id} active={table.active} />
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-col gap-3 border-t border-border pt-4">
            <h3 className="font-semibold">{t('wheel.addTitle')}</h3>
            <CasinoWheelAddForm />
          </div>
        </Card>

        <Card id="casino-settings" title={t('settings.title')} intro={t('settings.intro')}>
          <CasinoSettingsForm groups={groups} />
        </Card>
      </NextIntlClientProvider>

      <Card id="casino-actions" title={t('actions.title')} intro={t('actions.intro')}>
        {actions.length === 0 ? (
          <p className="text-muted-foreground">{t('actions.none')}</p>
        ) : (
          <ul className="divide-y">
            {actions.map((a) => (
              <li key={a.id} className="flex flex-wrap justify-between gap-x-4 py-2">
                <span>
                  {t(`actions.kinds.${a.action as ActionKind}`)}
                  {a.game && <> · {gameName(a.game)}</>}
                  {a.action.startsWith('wheel') && (
                    <>
                      {' '}
                      ·{' '}
                      {t('actions.table', {
                        id: String((a.detail as { table_id?: number } | null)?.table_id ?? ''),
                      })}
                    </>
                  )}
                  {' · '}
                  {a.reason}
                  {a.actor_username && (
                    <>
                      {' · '}
                      <bdi dir="ltr">{a.actor_username}</bdi>
                    </>
                  )}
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
