import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

import {
  CasinoDisclosureForm,
  CasinoFlagReviewForm,
  CasinoGameForm,
  CasinoKillForm,
  CasinoOpenRoundForm,
  CasinoRealResumeForm,
  CasinoRealSwitchForm,
  CasinoReserveForm,
  CasinoSettingsForm,
  CasinoWheelAddForm,
  CasinoWheelSwitchForm,
} from '@/components/admin/casino-actions';
import { Notice, Tag } from '@/components/ui/display';
import { Group, Row } from '@/components/ui/list';
import { ScrollRegion } from '@/components/ui/scroll-region';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import { loadCasinoAdmin, type CasinoFlag, type CasinoStat } from '@/lib/admin/casino';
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

type T = Awaited<ReturnType<typeof getTranslations<'admin.casino'>>>;

/** The three periods of per-game numbers, demo or real. */
function StatsTables({
  rows,
  testId,
  t,
  expected,
}: {
  rows: CasinoStat[];
  testId: string;
  t: T;
  expected: string | null;
}) {
  return PERIODS.map((period) => (
    <div key={period} className="flex flex-col gap-2">
      <h3 className="font-semibold">{t(`stats.periods.${period}`)}</h3>
      <ScrollRegion label={t(`stats.periods.${period}`)}>
        <div className="overflow-x-auto">
          <table className="w-full text-start" data-testid={`${testId}-${period}`}>
            <thead>
              <tr className="text-sm text-muted-foreground">
                <th scope="col" className="py-2 pe-4 text-start font-normal">
                  {t('stats.game')}
                </th>
                {(
                  ['rounds', 'players', 'bets', 'paid', 'houseNet', 'actual', 'expected'] as const
                ).map((column) => (
                  <th key={column} scope="col" className="px-2 py-2 text-end font-normal">
                    {t(`stats.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows
                .filter((row) => row.period === period)
                .map((row) => (
                  <tr key={row.game}>
                    <th scope="row" className="py-2 pe-4 text-start font-normal">
                      {t(`games.names.${row.game as GameKey}`)}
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
        </div>
      </ScrollRegion>
    </div>
  ));
}

// The real-money casino on top (step 5c-5b), then the demo casino (step 5c-6): its switches, games, wheel tables, demo numbers and values. Each
// change goes through a database function that checks casino.manage and a fresh code again.
export default async function Page({ params }: PageProps<'/[locale]/admin/casino'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin.casino' });
  const { admin, auth } = await getMessages();
  const {
    state,
    games,
    tables,
    stats,
    actions,
    groups,
    failed,
    overview,
    realStats,
    topWins,
    dailyChecks,
    corrections,
    disclosure,
    flags,
  } = await loadCasinoAdmin();

  if (failed || !state || !overview) {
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
  const missingLabel = (key: string) =>
    key === 'disclosure' || key === 'reserve' ? t(`real.missingExtra.${key}`) : settingLabel(key);
  const problemLabel = (problem: string) => {
    const [kind = '', game = ''] = problem.split(':');
    return t.has(`real.checks.problems.${kind}` as 'title')
      ? t(`real.checks.problems.${kind}` as 'title', { game: game ? gameName(game) : '' })
      : problem;
  };

  const openFlags = flags.filter((f) => !f.decision);
  // Open flags first, then the reviewed ones.
  const orderedFlags = [...openFlags, ...flags.filter((f) => f.decision)];
  const flagLine = (flag: CasinoFlag): ReactNode => {
    const d = (flag.detail ?? {}) as Record<string, unknown>;
    switch (flag.kind) {
      case 'luck': {
        const chance = Number(d.chance);
        return t('real.flags.luck', {
          rounds: String(d.rounds ?? ''),
          wins: String(d.wins ?? ''),
          expected: String(d.expected ?? ''),
          odds:
            chance > 0 && 1 / chance < 1e9
              ? Math.round(1 / chance).toLocaleString('en-US')
              : '1,000,000,000+',
        });
      }
      case 'bot':
        return (
          <>
            {t('real.flags.bot', {
              bets: String(d.bets ?? ''),
              spread: String(d.spread_ms ?? ''),
              gap: String(d.average_gap_ms ?? ''),
            })}
            {d.last_round != null && (
              <>
                {' · '}
                <Link
                  href={`/admin/casino/rounds/${String(d.last_round)}`}
                  className="text-tint underline underline-offset-4"
                >
                  {t('real.flags.lastRound')}
                </Link>
              </>
            )}
          </>
        );
      case 'wash':
        return t('real.flags.wash', {
          window: String(d.window ?? ''),
          movedIn: decimalText(String(d.moved_in ?? '')),
          movedOut: decimalText(String(d.moved_out ?? '')),
          wagered: decimalText(String(d.wagered ?? '')),
        });
      case 'shared_device': {
        const accounts = (Array.isArray(d.accounts) ? d.accounts : []) as {
          id: string;
          username: string;
        }[];
        const others = accounts
          .filter((a) => a.id !== flag.user_id)
          .map((a) => a.username)
          .join(', ');
        return t('real.flags.shared_device', { others });
      }
      default:
        return null;
    }
  };

  return (
    <>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <p className="text-muted-foreground">{t('intro')}</p>

      <h2 className="text-lg font-semibold">{t('real.title')}</h2>
      <p className="text-muted-foreground">{t('real.intro')}</p>

      <NextIntlClientProvider messages={{ admin, auth }}>
        <Card id="real-status" title={t('real.status.title')} intro={t('real.status.intro')}>
          <p>
            {t('real.status.realMoney')}: <Tag>{onOff(overview.real_on)}</Tag>
          </p>
          <p>
            {t('real.status.paused')}:{' '}
            <Tag>{overview.paused_at ? t('real.status.pausedYes') : t('real.status.pausedNo')}</Tag>
            {overview.paused_at && (
              <>
                {' '}
                <LocalTime iso={overview.paused_at} locale={locale} />
              </>
            )}
          </p>
          {overview.missing.length > 0 && (
            <Notice kind="error" title={t('real.status.missing')}>
              <ul className="list-disc ps-5" data-testid="casino-real-missing">
                {overview.missing.map((key) => (
                  <li key={key}>{missingLabel(key)}</li>
                ))}
              </ul>
            </Notice>
          )}
          <CasinoRealSwitchForm on={overview.real_on} />
          {overview.paused_at && (
            <div className="flex flex-col gap-3 border-t border-border pt-4">
              <h3 className="font-semibold">{t('real.status.resumeTitle')}</h3>
              <CasinoRealResumeForm />
            </div>
          )}
        </Card>

        <Card id="real-flags" title={t('real.flags.title')} intro={t('real.flags.intro')}>
          <p>
            {t('real.flags.openCount')}: <N value={String(openFlags.length)} />
          </p>
          {orderedFlags.length === 0 ? (
            <p className="text-muted-foreground">{t('real.flags.none')}</p>
          ) : (
            <ul className="divide-y">
              {orderedFlags.map((flag) => (
                <li key={flag.id} className="flex flex-col gap-2 py-3">
                  <span>
                    <Tag>{t(`real.flags.kinds.${flag.kind as 'luck'}`)}</Tag> ·{' '}
                    <bdi dir="ltr">{flag.username}</bdi> ·{' '}
                    <LocalTime iso={flag.created_at} locale={locale} />
                  </span>
                  <span className="text-sm text-muted-foreground">{flagLine(flag)}</span>
                  {flag.decision ? (
                    <span className="text-sm">
                      <Tag>{t(`real.flags.decisions.${flag.decision as 'cleared'}`)}</Tag> ·{' '}
                      {flag.review_reason}
                      {flag.reviewer_username && (
                        <>
                          {' · '}
                          <bdi dir="ltr">{flag.reviewer_username}</bdi>
                        </>
                      )}
                      {flag.reviewed_at && (
                        <>
                          {' · '}
                          <LocalTime iso={flag.reviewed_at} locale={locale} />
                        </>
                      )}
                    </span>
                  ) : (
                    <CasinoFlagReviewForm flag={flag.id} />
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card id="real-reserve" title={t('real.reserve.title')} intro={t('real.reserve.intro')}>
          <Group>
            <Row label={t('real.reserve.reserve')}>
              <N value={overview.reserve} />
            </Row>
            <Row label={t('real.reserve.maxPayout')} note={t('real.reserve.maxPayoutNote')}>
              <N value={overview.max_payout} />
            </Row>
            <Row label={t('real.reserve.fundedTotal')}>
              <N value={overview.funded_total} />
            </Row>
            <Row label={t('real.reserve.withdrawnTotal')}>
              <N value={overview.withdrawn_total} />
            </Row>
            <Row label={t('real.reserve.dropToday')}>
              <N value={overview.drop_today_percent} suffix="%" />
            </Row>
            <Row label={t('real.reserve.playersToday')}>
              <N value={String(overview.players_today)} />
            </Row>
            <Row label={t('real.reserve.balances')}>
              <N value={overview.casino_balances} />
            </Row>
            <Row label={t('real.reserve.shortfall')} note={t('real.reserve.shortfallNote')}>
              <N value={overview.corrections_shortfall} />
            </Row>
          </Group>
          <CasinoReserveForm />
        </Card>

        <Card
          id="real-disclosure"
          title={t('real.disclosure.title')}
          intro={t('real.disclosure.intro')}
        >
          <p>
            {disclosure ? (
              <>
                {t('real.disclosure.version', { version: disclosure.version })} ·{' '}
                <LocalTime iso={disclosure.published_at} locale={locale} />
              </>
            ) : (
              t('real.disclosure.none')
            )}
          </p>
          {disclosure && (
            <>
              <details className="rounded-xl bg-muted p-3">
                <summary className="cursor-pointer font-semibold">
                  {t('real.disclosure.ar')}
                </summary>
                <p dir="rtl" className="mt-2 whitespace-pre-wrap">
                  {disclosure.body_ar}
                </p>
              </details>
              <details className="rounded-xl bg-muted p-3">
                <summary className="cursor-pointer font-semibold">
                  {t('real.disclosure.en')}
                </summary>
                <p dir="ltr" className="mt-2 whitespace-pre-wrap">
                  {disclosure.body_en}
                </p>
              </details>
            </>
          )}
          <div className="flex flex-col gap-3 border-t border-border pt-4">
            <h3 className="font-semibold">{t('real.disclosure.publishTitle')}</h3>
            <CasinoDisclosureForm />
          </div>
        </Card>
      </NextIntlClientProvider>

      <Card id="real-stats" title={t('real.stats.title')} intro={t('real.stats.intro')}>
        <StatsTables rows={realStats} testId="casino-real-stats" t={t} expected={expected} />
      </Card>

      <Card id="real-top" title={t('real.top.title')} intro={t('real.top.intro')}>
        {topWins.length === 0 ? (
          <p className="text-muted-foreground">{t('real.top.none')}</p>
        ) : (
          <ul className="divide-y">
            {topWins.map((win) => (
              <li key={win.round_id} className="flex flex-wrap justify-between gap-x-4 py-2">
                <Link
                  href={`/admin/casino/rounds/${win.round_id}`}
                  className="text-tint underline underline-offset-4"
                >
                  {t('real.top.round', { id: win.round_id })}
                </Link>
                <span>
                  <bdi dir="ltr">{win.username}</bdi> · {gameName(win.game)} ·{' '}
                  {t('real.top.line', {
                    bet: decimalText(win.bet),
                    payout: decimalText(win.payout),
                    net: decimalText(win.net),
                  })}{' '}
                  · <LocalTime iso={win.created_at} locale={locale} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card id="real-checks" title={t('real.checks.title')} intro={t('real.checks.intro')}>
        {dailyChecks.length === 0 ? (
          <p className="text-muted-foreground">{t('real.checks.none')}</p>
        ) : (
          <ul className="flex flex-col gap-4">
            {dailyChecks.map((check) => (
              <li
                key={check.day}
                data-testid="casino-daily-check"
                className="flex flex-col gap-2 border-t border-border pt-4"
              >
                <h3 className="flex flex-wrap items-center gap-2 font-semibold">
                  <bdi dir="ltr">{check.day}</bdi>
                  {check.problems.map((problem) => (
                    <Tag key={problem}>{problemLabel(problem)}</Tag>
                  ))}
                </h3>
                <p>
                  {t('real.checks.reserve')}: <N value={check.reserve_start} /> →{' '}
                  <N value={check.reserve_end} /> · {t('real.checks.expected')}:{' '}
                  <N value={check.expected_rtp} suffix="%" />
                </p>
                <ul className="text-sm text-muted-foreground">
                  {(['roll', 'rise', 'wheel'] as const).map((key) => {
                    const g = check.games[key];
                    return g ? (
                      <li key={key}>
                        {gameName(key)}:{' '}
                        {t('real.checks.game', {
                          rounds: g.rounds,
                          bet: decimalText(g.bet),
                          paid: decimalText(g.paid),
                          rtp: decimalText(g.rtp),
                        })}
                      </li>
                    ) : null;
                  })}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card
        id="real-corrections"
        title={t('real.corrections.title')}
        intro={t('real.corrections.intro')}
      >
        {corrections.length === 0 ? (
          <p className="text-muted-foreground">{t('real.corrections.none')}</p>
        ) : (
          <ul className="divide-y">
            {corrections.map((c) => (
              <li key={c.id} className="flex flex-col gap-1 py-2">
                <span>
                  <Link
                    href={`/admin/casino/rounds/${c.round_id}`}
                    className="text-tint underline underline-offset-4"
                  >
                    {t('real.top.round', { id: c.round_id })}
                  </Link>{' '}
                  · <bdi dir="ltr">{c.username}</bdi> · {gameName(c.game)} ·{' '}
                  {t('real.corrections.line', {
                    oldPayout: decimalText(c.old_payout),
                    truePayout: decimalText(c.true_payout),
                    moved: decimalText(c.moved),
                    shortfall: decimalText(c.shortfall),
                  })}
                </span>
                <span className="text-sm text-muted-foreground">
                  {c.reason}
                  {c.actor_username && (
                    <>
                      {' · '}
                      <bdi dir="ltr">{c.actor_username}</bdi>
                    </>
                  )}
                  {' · '}
                  <LocalTime iso={c.created_at} locale={locale} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <NextIntlClientProvider messages={{ admin, auth }}>
        <Card id="real-open" title={t('real.open.title')} intro={t('real.open.intro')}>
          <CasinoOpenRoundForm />
        </Card>
      </NextIntlClientProvider>

      <h2 className="text-lg font-semibold">{t('real.demoTitle')}</h2>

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
        <StatsTables rows={stats} testId="casino-stats" t={t} expected={expected} />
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
