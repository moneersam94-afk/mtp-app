import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

import { Avatar } from '@/components/account/avatar';
import { PinForm, RewardsSuspendForm, TakeBackSharesForm } from '@/components/admin/level-actions';
import { PhaseTag } from '@/components/admin/phase-tag';
import {
  AdjustBalanceForm,
  ChangeEmailForm,
  CloseAccountForm,
  ReopenAccountForm,
  ChangeUsernameForm,
  MessageForm,
  PictureActions,
  ResetTwoFactorForm,
  RevokeAddressForm,
  SetAddressForm,
  ReviewFlagForm,
  SessionActions,
  SuspensionActions,
  UnlinkForm,
} from '@/components/admin/subscriber-actions';
import { Amount, ProfitLoss } from '@/components/ui/amount';
import { DataTable, Notice, Tag } from '@/components/ui/display';
import { Group, Row } from '@/components/ui/list';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import { loadSubscriber } from '@/lib/admin/load';
import { loadMemberStanding, type MemberChange, type MemberStanding } from '@/lib/admin/levels';
import {
  activeSuspension,
  type AccountClosure,
  inLanguage,
  readUserId,
  type AccountStanding,
  type AdminMessage,
  type DeviceReport,
  type SubscriberActivity,
  type SubscriberProfile,
  type WithdrawalAddress,
} from '@/lib/admin/subscribers';
import { avatarUrl } from '@/lib/avatar';
import type { KycStatus } from '@/lib/kyc';
import { parseUsdt } from '@/lib/money';
import { readLocale } from '@/lib/read-locale';
import { supabaseUrl } from '@/lib/supabase/env';
import type { Database } from '@/types/database';

type Props = PageProps<'/[locale]/admin/subscribers/[id]'>;
type T = Awaited<ReturnType<typeof getTranslations<'admin.subscribers'>>>;
type Locale = Awaited<ReturnType<typeof readLocale>>;
type AuditRow = Database['public']['Functions']['admin_subscriber_audit']['Returns'][number];
type AdjustmentRow =
  Database['public']['Functions']['admin_list_balance_adjustments']['Returns'][number];

const ACCOUNT_ACTIONS = [
  'sign_out',
  'reset_two_factor',
  'unlink_google',
  'unlink_wallet',
  'change_email',
  'change_username',
  'set_address',
  'revoke_address',
  'reopen',
] as const;
const isAccountAction = (action: string): action is (typeof ACCOUNT_ACTIONS)[number] =>
  (ACCOUNT_ACTIONS as readonly string[]).includes(action);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('subscribers.title') };
}

const BALANCES = ['available', 'in_trades', 'pending_withdrawal', 'pending_rewards'] as const;

type Loose = { (key: string): string; has(key: string): boolean };

/** A code the messages may not know yet is shown as it is rather than breaking the page. */
function label(translator: unknown, group: string | null, key: string) {
  const t = translator as Loose;
  const full = group ? `${group}.${key}` : key;
  return t.has(full) ? t(full) : key;
}

// One subscriber (task 1.9b). Opening the page is recorded by the database before it
// answers; everything shown comes from that one call.
export default async function Page({ params }: Props) {
  const locale = await readLocale(params);
  const userId = readUserId((await params).id);
  if (!userId) notFound();
  const t = await getTranslations({ locale, namespace: 'admin.subscribers' });
  const [
    {
      profile,
      devices,
      standing,
      address,
      addressFailed,
      activity,
      audit,
      messages,
      adjustments,
      closure,
      failed,
    },
    member,
  ] = await Promise.all([loadSubscriber(userId), loadMemberStanding(userId)]);

  return (
    <>
      <Link
        href="/admin/subscribers"
        className="inline-flex min-h-11 items-center self-start underline underline-offset-4"
      >
        {t('back')}
      </Link>
      {failed || !profile ? (
        <Notice kind="error" title={t('loadFailed')} />
      ) : (
        <Profile
          profile={profile}
          devices={devices}
          standing={standing}
          address={address}
          addressFailed={addressFailed}
          activity={activity}
          audit={audit}
          messages={messages}
          adjustments={adjustments}
          closure={closure}
          member={member}
          locale={locale}
          t={t}
        />
      )}
    </>
  );
}

async function Profile({
  profile,
  devices,
  standing,
  address,
  addressFailed,
  activity,
  audit,
  messages,
  adjustments,
  closure,
  member,
  locale,
  t,
}: {
  profile: SubscriberProfile;
  devices: DeviceReport | null;
  standing: AccountStanding | null;
  address: WithdrawalAddress | null;
  addressFailed: boolean;
  activity: SubscriberActivity | null;
  audit: AuditRow[] | null;
  messages: AdminMessage[];
  adjustments: AdjustmentRow[];
  closure: AccountClosure | null;
  member: { standing: MemberStanding | null; changes: MemberChange[]; failed: boolean };
  locale: Locale;
  t: T;
}) {
  const kycT = await getTranslations({ locale, namespace: 'identity.status' });
  const categoryT = await getTranslations({ locale, namespace: 'wallet.categories' });
  const withdrawalT = await getTranslations({ locale, namespace: 'wallet.withdraw.mine.status' });
  const houseT = await getTranslations({ locale, namespace: 'admin.house' });
  const supportT = await getTranslations({ locale, namespace: 'admin.support' });
  const countries = new Intl.DisplayNames([locale], { type: 'region' });
  const { account, kyc } = profile;
  const suspension = activeSuspension(profile);
  const linked = standing?.linked ?? null;
  const ltr = (chunks: React.ReactNode) => <bdi dir="ltr">{chunks}</bdi>;
  const scopeOf = (id: number) => standing?.scopes[String(id)] ?? 'trading';
  // What reached the account after its closure: a correction in the person's favour, or the
  // admin's own adjustment. Closing needs every balance at zero.
  const owed = [
    ...BALANCES.map((key) => [key, parseUsdt(profile.balances[key])] as const),
    ...(activity
      ? (['in_positions', 'casino'] as const).map((key) => [key, parseUsdt(activity[key])] as const)
      : []),
  ].filter(([, amount]) => !amount.isZero());
  const frozen = Boolean(suspension && scopeOf(suspension.id) === 'full');
  const none = t('account.none');
  const time = (iso: string | null) => (iso ? <LocalTime iso={iso} locale={locale} /> : none);
  const person = (p: { id: string; username: string | null; email: string }) => (
    <Link
      href={`/admin/subscribers/${p.id}`}
      className="inline-flex min-h-11 items-center underline underline-offset-4"
    >
      <bdi>{p.username ?? p.email}</bdi>
    </Link>
  );
  const code = (value: string | null) =>
    value ? (
      <bdi dir="ltr" className="break-all">
        {value}
      </bdi>
    ) : (
      none
    );

  return (
    <article className="flex flex-col gap-6" data-testid="subscriber-profile" data-id={account.id}>
      <header className="flex flex-wrap items-center gap-4">
        <Avatar
          username={account.username}
          url={avatarUrl(supabaseUrl, account.avatar_path)}
          size="lg"
        />
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-xl font-semibold" data-testid="subscriber-name">
            <bdi>{account.username ?? t('noUsername')}</bdi>
          </h1>
          <p className="text-muted-foreground">
            <bdi>{account.email}</bdi>
          </p>
          <div className="flex flex-wrap gap-2">
            <Tag>{kycT(kyc.status as KycStatus)}</Tag>
            {suspension && (
              <Tag>
                <span data-testid="subscriber-suspended">
                  {frozen ? t('frozenTag') : t('suspendedTag')}
                </span>
              </Tag>
            )}
            {closure && (
              <Tag>
                <span data-testid="subscriber-closed">{t('closedTag')}</span>
              </Tag>
            )}
          </div>
        </div>
      </header>

      <Group title={t('sections.account')}>
        <Row label={t('account.email')}>
          <bdi>{account.email}</bdi>
        </Row>
        <Row label={t('account.username')}>
          <bdi>{account.username ?? none}</bdi>
        </Row>
        <Row label={t('account.createdAt')}>{time(account.created_at)}</Row>
        <Row label={t('account.lastSignIn')}>{time(account.last_sign_in_at)}</Row>
        <Row label={t('account.referralCode')}>{code(account.referral_code)}</Row>
        <Row label={t('account.twoFactor')}>
          {account.two_factor ? t('account.on') : t('account.off')}
        </Row>
        <Row label={t('account.roles')}>
          {account.roles.length ? <bdi dir="ltr">{account.roles.join(', ')}</bdi> : none}
        </Row>
        {profile.withdrawal_controls && (
          <Row label={t('account.withdrawalControls')} note={profile.withdrawal_controls.reason}>
            <span className="flex flex-wrap gap-2">
              {profile.withdrawal_controls.paused && <Tag>{t('account.paused')}</Tag>}
              {profile.withdrawal_controls.address_locked && (
                <Tag>{t('account.addressLocked')}</Tag>
              )}
            </span>
          </Row>
        )}
      </Group>

      <Group title={t('sections.balances')}>
        {BALANCES.map((key) => (
          <Row key={key} label={t(`balances.${key}`)}>
            <span data-testid={`subscriber-balance-${key}`}>
              <Amount value={parseUsdt(profile.balances[key])} />
            </span>
          </Row>
        ))}
        {activity &&
          (['in_positions', 'casino'] as const).map((key) => (
            <Row key={key} label={t(`balances.${key}`)}>
              <span data-testid={`subscriber-balance-${key}`}>
                <Amount value={parseUsdt(activity[key])} />
              </span>
            </Row>
          ))}
      </Group>

      <Card title={t('sections.adjust')} id="adjust">
        <AdjustBalanceForm userId={account.id} />
        {adjustments.length > 0 && (
          <ul className="divide-y" data-testid="balance-adjustments">
            {adjustments.map((row) => (
              <li key={row.transaction_id} className="flex flex-col gap-1 py-3">
                <span className="font-semibold">
                  {t(`adjust.directions.${row.direction === 'debit' ? 'debit' : 'credit'}`)}
                  {': '}
                  <Amount value={parseUsdt(row.amount)} />
                  {' · '}
                  {label(t, 'adjust.counters', row.counter)}
                </span>
                <span>
                  <bdi>{row.reason}</bdi>
                </span>
                <span className="text-sm text-muted-foreground">
                  {time(row.created_at)}
                  {row.actor_email && (
                    <>
                      {' · '}
                      <bdi>{row.actor_email}</bdi>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title={t('sections.suspension')} id="suspension">
        <p className="text-muted-foreground">{t('suspension.explain')}</p>
        <p className="text-muted-foreground">{t('suspension.explainFreeze')}</p>
        {suspension ? (
          <Notice title={frozen ? t('suspension.activeFrozen') : t('suspension.active')}>
            <p data-testid="suspension-end">
              {suspension.ends_at ? (
                <>
                  {t('suspension.until')} <LocalTime iso={suspension.ends_at} locale={locale} />
                </>
              ) : (
                t('suspension.noEnd')
              )}
            </p>
            <p>
              <bdi>{suspension.reason}</bdi>
            </p>
          </Notice>
        ) : (
          <p data-testid="subscriber-not-suspended">{t('suspension.none')}</p>
        )}
        <SuspensionActions userId={account.id} suspended={Boolean(suspension)} frozen={frozen} />
        {profile.suspensions.length > 0 && (
          <div className="flex flex-col gap-2">
            <h3 className="font-semibold">{t('suspension.history')}</h3>
            <ul className="divide-y" data-testid="suspension-history">
              {profile.suspensions.map((row) => (
                <li key={row.id} className="flex flex-col gap-1 py-3">
                  <span>
                    <LocalTime iso={row.created_at} locale={locale} /> · <bdi>{row.reason}</bdi>
                  </span>
                  <span className="text-sm text-muted-foreground" data-testid="suspension-scope">
                    {t(`suspension.scopes.${scopeOf(row.id)}`)}
                  </span>
                  {row.created_by && (
                    <span className="text-sm text-muted-foreground">
                      {t('suspension.by', { email: row.created_by })}
                    </span>
                  )}
                  {row.lifted_at && (
                    <span className="text-sm text-muted-foreground">
                      {t('suspension.liftedAt')} <LocalTime iso={row.lifted_at} locale={locale} />
                      {row.lift_reason && (
                        <>
                          {' · '}
                          <bdi>{row.lift_reason}</bdi>
                        </>
                      )}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      <Card title={t('sections.sessions')} id="sessions">
        <p className="text-muted-foreground">{t('sessions.explain')}</p>
        <p data-testid="session-count">
          {standing ? t('sessions.count', { count: standing.sessions }) : t('sessions.unknown')}
        </p>
        <SessionActions userId={account.id} />
        {standing && standing.actions.length > 0 && (
          <div className="flex flex-col gap-2">
            <h3 className="font-semibold">{t('sessions.history')}</h3>
            <ul className="divide-y" data-testid="account-actions">
              {standing.actions.map((row) => (
                <li key={row.id} className="flex flex-col gap-1 py-3">
                  <span>
                    <LocalTime iso={row.created_at} locale={locale} /> ·{' '}
                    {isAccountAction(row.action) ? t(`sessions.actions.${row.action}`) : row.action}{' '}
                    · <bdi>{row.reason}</bdi>
                  </span>
                  {row.created_by && (
                    <span className="text-sm text-muted-foreground">
                      {t('suspension.by', { email: row.created_by })}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      <Card title={t('sections.security')} id="security">
        <h3 id="linked-sign-ins" className="scroll-mt-24 font-semibold">
          {t('security.linkedTitle')}
        </h3>
        {standing && standing.two_factor_apps !== undefined && (
          <ul className="flex flex-col gap-1" data-testid="security-state">
            {linked && (
              <>
                <li>
                  {linked.google.length > 0
                    ? t.rich('security.google', { email: linked.google.join(', '), v: ltr })
                    : t('security.googleNone')}
                </li>
                <li>
                  {linked.wallet
                    ? t.rich('security.wallet', { address: linked.wallet, v: ltr })
                    : t('security.walletNone')}
                </li>
                <li>{linked.password ? t('security.passwordOn') : t('security.passwordOff')}</li>
                <li>
                  {linked.email_code ? t('security.emailCodeOn') : t('security.emailCodeOff')}
                </li>
              </>
            )}
            <li>{standing.two_factor_apps > 0 ? t('security.appOn') : t('security.appOff')}</li>
            <li>{t('security.passkeys', { count: standing.passkeys ?? 0 })}</li>
            {standing.withdrawals_held_until && (
              <li data-testid="withdrawals-held">
                {t.rich('security.heldUntil', {
                  when: () => (
                    <LocalTime iso={standing.withdrawals_held_until as string} locale={locale} />
                  ),
                })}
              </li>
            )}
          </ul>
        )}
        {linked && linked.google.length > 0 && (
          <h3 className="font-semibold">{t('security.unlink.google.button')}</h3>
        )}
        <UnlinkForm
          userId={account.id}
          method="google"
          linked={Boolean(linked && linked.google.length > 0)}
        />
        {linked?.wallet && <h3 className="font-semibold">{t('security.unlink.wallet.button')}</h3>}
        <UnlinkForm userId={account.id} method="wallet" linked={Boolean(linked?.wallet)} />
        <h3 className="font-semibold">{t('security.reset.title')}</h3>
        <ResetTwoFactorForm userId={account.id} />
        <h3 className="font-semibold">{t('security.email.title')}</h3>
        <ChangeEmailForm userId={account.id} google={linked?.google ?? []} />
        <h3 className="font-semibold">{t('security.username.title')}</h3>
        <ChangeUsernameForm userId={account.id} />
      </Card>

      <Card title={t('sections.address')} id="address">
        {address ? (
          <div className="flex flex-col gap-1" data-testid="withdrawal-address">
            <span>
              {t('address.current')}: <bdi dir="ltr">{address.address}</bdi>
            </span>
            {address.set_by_admin && (
              <span>
                <Tag>{t('address.setByAdmin')}</Tag>
              </span>
            )}
            {address.frozen_until && (
              <span className="text-sm text-muted-foreground">
                {t.rich('address.frozenUntil', {
                  when: () => <LocalTime iso={address.frozen_until as string} locale={locale} />,
                })}
              </span>
            )}
            {address.locked && <Notice title={t('address.locked')} />}
          </div>
        ) : (
          !addressFailed && <p className="text-muted-foreground">{t('address.none')}</p>
        )}
        <h3 className="font-semibold">{t('address.set.title')}</h3>
        <SetAddressForm userId={account.id} />
        {address && (
          <>
            <h3 className="font-semibold">{t('address.revoke.title')}</h3>
            <RevokeAddressForm userId={account.id} />
          </>
        )}
      </Card>

      <Card title={t('sections.picture')} id="picture">
        <PictureActions userId={account.id} hasPicture={Boolean(account.avatar_path)} />
      </Card>

      <Group title={t('sections.kyc')}>
        <Row label={t('kyc.status')}>{kycT(kyc.status as KycStatus)}</Row>
        {kyc.full_name && (
          <Row label={t('kyc.name')}>
            <bdi>{kyc.full_name}</bdi>
          </Row>
        )}
        {kyc.country && (
          <Row label={t('kyc.country')}>{countries.of(kyc.country) ?? kyc.country}</Row>
        )}
        {kyc.submitted_at && <Row label={t('kyc.submittedAt')}>{time(kyc.submitted_at)}</Row>}
        {kyc.reason && (
          <Row label={t('kyc.reason')}>
            <bdi>{kyc.reason}</bdi>
          </Row>
        )}
        {kyc.status !== 'unverified' && (
          <Row label={t('kyc.open')}>
            <Link
              href={{ pathname: '/admin/kyc', query: { status: kyc.status } }}
              className="inline-flex min-h-11 items-center underline underline-offset-4"
            >
              {kycT(kyc.status as KycStatus)}
            </Link>
          </Row>
        )}
      </Group>

      <Card title={t('sections.flags')} id="flags">
        {profile.flags.same_id_number.length === 0 &&
        profile.flags.same_withdrawal_address.length === 0 ? (
          <p data-testid="subscriber-no-flags">{t('flags.none')}</p>
        ) : (
          <>
            {profile.flags.same_id_number.length > 0 && (
              <div className="flex flex-col gap-1" data-testid="flag-same-id">
                <h3 className="font-semibold">{t('flags.sameIdNumber')}</h3>
                <ul>
                  {profile.flags.same_id_number.map((p) => (
                    <li key={p.id}>{person(p)}</li>
                  ))}
                </ul>
              </div>
            )}
            {profile.flags.same_withdrawal_address.length > 0 && (
              <div className="flex flex-col gap-1" data-testid="flag-same-address">
                <h3 className="font-semibold">{t('flags.sameWithdrawalAddress')}</h3>
                <ul>
                  {profile.flags.same_withdrawal_address.map((p) => (
                    <li key={`${p.id}-${p.address}`} className="flex flex-wrap gap-2">
                      {person(p)}
                      <span className="text-sm text-muted-foreground">{code(p.address)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </Card>

      <Devices report={devices} userId={account.id} locale={locale} t={t} />

      <Card title={t('sections.referral')} id="referral">
        <p>
          {profile.referrer ? (
            <>
              {t('referral.referrer')} {person(profile.referrer)}
            </>
          ) : (
            t('referral.noReferrer')
          )}
        </p>
        <h3 className="font-semibold">
          {t('referral.referees', { count: profile.referee_count })}
        </h3>
        {profile.referees.length === 0 ? (
          <p className="text-muted-foreground">{t('referral.noReferees')}</p>
        ) : (
          <ul data-testid="subscriber-referees">
            {profile.referees.map((p) => (
              <li key={p.id}>{person(p)}</li>
            ))}
          </ul>
        )}
        <p className="text-muted-foreground">
          {t('referral.secondGeneration', { count: profile.second_generation_count })}
        </p>
      </Card>

      <Standing member={member} profile={profile} locale={locale} t={t} />

      <List title={t('sections.trades')} empty={profile.trades.length === 0} t={t}>
        <DataTable
          caption={t('sections.trades')}
          columns={[
            { key: 'date', label: t('lists.date'), date: true },
            { key: 'code', label: t('lists.code') },
            { key: 'status', label: t('lists.status') },
            { key: 'amount', label: t('lists.amount'), numeric: true },
            { key: 'result', label: t('lists.result'), numeric: true },
          ]}
          rows={profile.trades.map((row) => ({
            id: String(row.id),
            cells: {
              date: time(row.joined_at),
              code: (
                <span className="flex flex-col gap-1">
                  <Link
                    href={`/admin/trades/${row.trade_id}`}
                    className="underline underline-offset-4"
                  >
                    <bdi dir="ltr">{row.code}</bdi>
                  </Link>
                  <span className="text-sm text-muted-foreground">
                    <bdi dir="ltr">{row.instrument}</bdi> · {label(t, 'sources', row.source)}
                  </span>
                </span>
              ),
              status: (
                <span className="flex flex-wrap gap-1">
                  <PhaseTag phase={row.phase} />
                  <Tag>{label(t, 'participationStatus', row.status)}</Tag>
                </span>
              ),
              amount: <Amount value={parseUsdt(row.amount)} />,
              result: row.net ? <ProfitLoss value={parseUsdt(row.net)} /> : none,
            },
          }))}
        />
      </List>

      <List title={t('sections.deposits')} empty={profile.deposits.length === 0} t={t}>
        <DataTable
          caption={t('sections.deposits')}
          columns={[
            { key: 'date', label: t('lists.date'), date: true },
            { key: 'status', label: t('lists.status') },
            { key: 'amount', label: t('lists.amount'), numeric: true },
          ]}
          rows={profile.deposits.map((row) => ({
            id: String(row.id),
            cells: {
              date: time(row.created_at),
              status: (
                <span className="flex flex-col gap-1">
                  <span>{label(t, 'depositStatus', row.status)}</span>
                  {row.hold_reason && (
                    <span className="text-sm text-muted-foreground">
                      {label(t, 'holdReasons', row.hold_reason)}
                    </span>
                  )}
                </span>
              ),
              amount: row.amount ? (
                <span>
                  <Amount value={parseUsdt(row.amount)} />{' '}
                  <bdi dir="ltr" className="text-sm text-muted-foreground">
                    {row.currency}
                  </bdi>
                </span>
              ) : (
                none
              ),
            },
          }))}
        />
      </List>

      <List title={t('sections.withdrawals')} empty={profile.withdrawals.length === 0} t={t}>
        <DataTable
          caption={t('sections.withdrawals')}
          columns={[
            { key: 'date', label: t('lists.date'), date: true },
            { key: 'status', label: t('lists.status') },
            { key: 'address', label: t('lists.address') },
            { key: 'amount', label: t('lists.amount'), numeric: true },
            { key: 'fee', label: t('lists.fee'), numeric: true },
            { key: 'net', label: t('lists.net'), numeric: true },
          ]}
          rows={profile.withdrawals.map((row) => ({
            id: String(row.id),
            cells: {
              date: time(row.created_at),
              status: label(withdrawalT, null, row.status),
              address: code(row.address),
              amount: <Amount value={parseUsdt(row.amount)} />,
              fee: <Amount value={parseUsdt(row.fee)} />,
              net: <Amount value={parseUsdt(row.net)} />,
            },
          }))}
        />
      </List>

      {activity && (
        <>
          <List title={t('sections.positions')} empty={activity.positions.length === 0} t={t}>
            <DataTable
              caption={t('sections.positions')}
              columns={[
                { key: 'date', label: t('lists.date'), date: true },
                { key: 'symbol', label: t('lists.instrument') },
                { key: 'side', label: t('lists.side') },
                { key: 'status', label: t('lists.status') },
                { key: 'margin', label: houseT('margin'), numeric: true },
                { key: 'result', label: houseT('result'), numeric: true },
              ]}
              rows={activity.positions.map((row) => ({
                id: String(row.id),
                cells: {
                  date: time(row.opened_at),
                  symbol: (
                    <Link
                      href={`/admin/house/positions/${row.id}`}
                      className="inline-flex min-h-11 items-center underline underline-offset-4"
                    >
                      <bdi dir="ltr">{row.symbol}</bdi>
                    </Link>
                  ),
                  side: `${houseT(`side.${row.side}`)} ×${row.leverage}`,
                  status: row.close_reason
                    ? label(houseT, 'closeReason', row.close_reason)
                    : t('lists.open'),
                  margin: <Amount value={parseUsdt(row.initial_margin)} />,
                  result: row.pnl ? <ProfitLoss value={parseUsdt(row.pnl)} /> : none,
                },
              }))}
            />
          </List>

          <List title={t('sections.tickets')} empty={activity.tickets.length === 0} t={t}>
            <DataTable
              caption={t('sections.tickets')}
              columns={[
                { key: 'date', label: t('lists.date'), date: true },
                { key: 'subject', label: t('lists.subject') },
                { key: 'category', label: t('lists.type') },
                { key: 'status', label: t('lists.status') },
              ]}
              rows={activity.tickets.map((row) => ({
                id: String(row.id),
                cells: {
                  date: time(row.updated_at),
                  subject: (
                    <Link
                      href={`/admin/support/${row.id}`}
                      className="inline-flex min-h-11 items-center underline underline-offset-4"
                    >
                      <bdi>{row.subject}</bdi>
                    </Link>
                  ),
                  category: label(supportT, 'categories', row.category),
                  status: label(supportT, 'statuses', row.status),
                },
              }))}
            />
          </List>
        </>
      )}

      <Card title={t('sections.close')} id="close">
        {closure ? (
          <>
            <Notice title={t('close.closed')}>
              <div className="flex flex-col gap-1" data-testid="account-closure">
                <span>
                  {t('close.closedAt')}: {time(closure.closed_at)}
                  {closure.closed_by && (
                    <>
                      {' · '}
                      {t('close.closedBy')}: <bdi>{closure.closed_by}</bdi>
                    </>
                  )}
                </span>
                <span>
                  {t('close.ticket')}:{' '}
                  <Link href={`/admin/support/${closure.ticket_id}`} className="underline">
                    #{closure.ticket_id}
                  </Link>
                </span>
                <span>
                  <bdi>{closure.reason}</bdi>
                </span>
                {owed.length > 0 && (
                  <div className="flex flex-col gap-1 pt-2" data-testid="closure-balance">
                    <p className="font-semibold">{t('close.balance')}</p>
                    {owed.map(([key, amount]) => (
                      <span key={key}>
                        {t(`balances.${key}`)}: <Amount value={amount} />
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </Notice>
            <h3 className="font-semibold">{t('close.reopen.title')}</h3>
            <ReopenAccountForm userId={account.id} />
          </>
        ) : (
          <CloseAccountForm userId={account.id} />
        )}
      </Card>

      <Card title={t('sections.messages')} id="messages">
        <MessageForm userId={account.id} />
        {messages.length > 0 && (
          <ul className="divide-y" data-testid="subscriber-messages">
            {messages.map((message) => (
              <li key={message.id} className="flex flex-col gap-1 py-3">
                <span className="font-semibold">
                  <bdi>{inLanguage(message.title, locale)}</bdi>
                </span>
                <span className="whitespace-pre-line">
                  <bdi>{inLanguage(message.body, locale)}</bdi>
                </span>
                <span className="text-sm text-muted-foreground">
                  {time(message.created_at)}
                  {message.created_by && (
                    <>
                      {' · '}
                      <bdi>{message.created_by}</bdi>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Group title={t('sections.addresses')}>
        <Row label={t('addresses.deposit')}>{code(profile.deposit_address)}</Row>
        {profile.withdrawal_addresses.map((row) => (
          <Row
            key={`${row.address}-${row.created_at}`}
            label={t('addresses.withdrawal')}
            note={label(t, 'addressStatus', row.status)}
          >
            {code(row.address)}
          </Row>
        ))}
      </Group>

      <List title={t('sections.history')} empty={profile.history.length === 0} t={t}>
        <DataTable
          caption={t('sections.history')}
          columns={[
            { key: 'date', label: t('lists.date'), date: true },
            { key: 'type', label: t('lists.type') },
            { key: 'account', label: t('lists.account') },
            { key: 'amount', label: t('lists.amount'), numeric: true },
          ]}
          rows={profile.history.map((row) => ({
            id: String(row.id),
            cells: {
              date: time(row.created_at),
              type: label(categoryT, null, row.category),
              account: label(t, 'balances', row.account),
              amount: <ProfitLoss value={parseUsdt(row.amount)} />,
            },
          }))}
        />
      </List>

      {audit && (
        <List title={t('sections.audit')} empty={audit.length === 0} t={t}>
          <DataTable
            caption={t('sections.audit')}
            columns={[
              { key: 'date', label: t('lists.date'), date: true },
              { key: 'action', label: t('lists.action') },
              { key: 'actor', label: t('lists.actor') },
              { key: 'reason', label: t('lists.reason') },
            ]}
            rows={audit.map((row) => ({
              id: String(row.id),
              cells: {
                date: time(row.occurred_at),
                action: <bdi dir="ltr">{row.action}</bdi>,
                actor: row.actor_email ? <bdi>{row.actor_email}</bdi> : none,
                reason: row.reason ? <bdi>{row.reason}</bdi> : none,
              },
            }))}
          />
        </List>
      )}
    </article>
  );
}

/**
 * Level and rank (task 2.1 part D2): where the subscriber stands now, what the admin can do
 * about it, and how it changed. Failing to load this leaves the rest of the profile alone.
 */
async function Standing({
  member,
  profile,
  locale,
  t,
}: {
  member: { standing: MemberStanding | null; changes: MemberChange[]; failed: boolean };
  profile: SubscriberProfile;
  locale: Locale;
  t: T;
}) {
  const lt = await getTranslations({ locale, namespace: 'admin.levels' });
  const { standing, changes } = member;
  if (member.failed || !standing) {
    return (
      <Card title={lt('standing.title')} id="standing">
        <Notice kind="error" title={t('loadFailed')} />
      </Card>
    );
  }
  const none = t('account.none');
  const time = (iso: string | null) => (iso ? <LocalTime iso={iso} locale={locale} /> : none);
  const levelName = (name: string | null) => (name ? lt(`levelNames.${name}` as never) : none);
  const rankName = (name: string | null) => (name ? lt(`rankNames.${name}` as never) : none);
  const loose = lt as unknown as Loose;

  return (
    <>
      <Group title={lt('standing.title')}>
        <Row label={lt('standing.level')}>
          <span data-testid="standing-level">{levelName(standing.level)}</span>
        </Row>
        <Row label={lt('standing.capital')} note={lt('standing.capitalNote')}>
          <Amount value={parseUsdt(standing.capital_average)} />
        </Row>
        {standing.level_pinned && (
          <Row
            label={lt('standing.levelPinned')}
            note={levelName(standing.stored_level) + ' · ' + lt('standing.storedNote')}
          >
            <span data-testid="standing-level-pinned">
              {levelName(standing.level_pinned)}
              {standing.level_pinned_until ? <> · {time(standing.level_pinned_until)}</> : null}
            </span>
          </Row>
        )}
        {standing.level_below_since && (
          <Row label={lt('standing.levelBelowSince')}>{time(standing.level_below_since)}</Row>
        )}
        <Row label={lt('standing.rank')}>
          <span data-testid="standing-rank">{rankName(standing.team_rank)}</span>
        </Row>
        <Row label={lt('standing.directActive')}>{standing.direct_active}</Row>
        <Row label={lt('standing.secondActive')}>{standing.second_active}</Row>
        {standing.rank_pinned && (
          <Row
            label={lt('standing.rankPinned')}
            note={rankName(standing.stored_rank) + ' · ' + lt('standing.storedNote')}
          >
            <span data-testid="standing-rank-pinned">
              {rankName(standing.rank_pinned)}
              {standing.rank_pinned_until ? <> · {time(standing.rank_pinned_until)}</> : null}
            </span>
          </Row>
        )}
        {standing.rank_below_since && (
          <Row label={lt('standing.rankBelowSince')}>{time(standing.rank_below_since)}</Row>
        )}
        <Row label={lt('standing.rewardsSuspended')}>
          <span data-testid="standing-rewards-suspended">
            {standing.rewards_suspended ? t('account.on') : t('account.off')}
          </span>
        </Row>
        {standing.joining_reward_status && (
          <Row label={lt('standing.joiningReward')}>
            {loose.has(`rewards.status.${standing.joining_reward_status}`)
              ? loose(`rewards.status.${standing.joining_reward_status}`)
              : standing.joining_reward_status}
          </Row>
        )}
        <Row label={lt('standing.rewardsEarned')}>{standing.joining_rewards_earned}</Row>
      </Group>

      <Card title={lt('actions.title')} id="standing-actions">
        <h3 className="font-semibold">{lt('actions.level')}</h3>
        <PinForm userId={profile.account.id} kind="level" pinned={standing.level_pinned} />
        <h3 className="font-semibold">{lt('actions.rank')}</h3>
        <PinForm userId={profile.account.id} kind="rank" pinned={standing.rank_pinned} />
        <h3 className="font-semibold">{lt('actions.rewards')}</h3>
        <p className="text-muted-foreground">{lt('suspend.explain')}</p>
        <RewardsSuspendForm userId={profile.account.id} suspended={standing.rewards_suspended} />
        <h3 className="font-semibold">{lt('shares.title')}</h3>
        {profile.referrer ? (
          <>
            <p className="text-muted-foreground">
              {lt('shares.explain')}{' '}
              <bdi>{profile.referrer.username ?? profile.referrer.email}</bdi>
            </p>
            <TakeBackSharesForm referee={profile.account.id} referrer={profile.referrer.id} />
          </>
        ) : (
          <p className="text-muted-foreground">{lt('shares.noReferrer')}</p>
        )}
        {standing.second_referrer && (
          <>
            <p className="text-muted-foreground">
              {lt('shares.explainSecond')}{' '}
              <Link href={`/admin/subscribers/${standing.second_referrer}`} className="underline">
                {lt('shares.openSecond')}
              </Link>
            </p>
            <TakeBackSharesForm referee={profile.account.id} referrer={standing.second_referrer} />
          </>
        )}
      </Card>

      <List title={lt('history.title')} empty={changes.length === 0} t={t}>
        <DataTable
          caption={lt('history.title')}
          columns={[
            { key: 'date', label: t('lists.date'), date: true },
            { key: 'what', label: lt('history.what') },
            { key: 'change', label: lt('history.change') },
            { key: 'reason', label: lt('history.reason') },
          ]}
          rows={changes.map((row, index) => {
            const name = row.scope === 'rank' ? rankName : levelName;
            return {
              id: `${row.created_at}-${index}`,
              cells: {
                date: time(row.created_at),
                what: `${lt(`history.scope.${row.scope}` as never)} · ${
                  loose.has(`history.kind.${row.kind}`)
                    ? loose(`history.kind.${row.kind}`)
                    : row.kind
                }`,
                change: (
                  <bdi>
                    {row.from_value ? name(row.from_value) : none} →{' '}
                    {row.to_value ? name(row.to_value) : none}
                  </bdi>
                ),
                reason: row.reason ? <bdi>{row.reason}</bdi> : none,
              },
            };
          })}
        />
      </List>
    </>
  );
}

/** The device section (task 1.9d): each device, the accounts on it, the addresses, the flags. */
function Devices({
  report,
  userId,
  locale,
  t,
}: {
  report: DeviceReport | null;
  userId: string;
  locale: Locale;
  t: T;
}) {
  const time = (iso: string) => <LocalTime iso={iso} locale={locale} />;
  const person = (p: { id: string; username: string | null; email: string }) => (
    <Link
      href={`/admin/subscribers/${p.id}`}
      className="inline-flex min-h-11 items-center underline underline-offset-4"
    >
      <bdi>{p.username ?? p.email}</bdi>
    </Link>
  );
  return (
    <Card title={t('devices.title')} id="devices">
      <p className="text-muted-foreground">{t('devices.intro')}</p>
      {!report ? (
        <Notice kind="error" title={t('loadFailed')} />
      ) : (
        <>
          <div className="flex flex-col gap-3" data-testid="device-flags">
            <h3 className="font-semibold">{t('devices.flags')}</h3>
            {report.flags.length === 0 && (
              <p className="text-muted-foreground">{t('devices.noFlags')}</p>
            )}
            {report.flags.map((flag) => (
              <div
                key={`${flag.kind}-${flag.subject}`}
                className="flex flex-col gap-2 rounded-md border p-3"
                data-testid="device-flag"
                data-kind={flag.kind}
              >
                <p className="font-semibold">
                  {t(`devices.kinds.${flag.kind}`, { count: flag.count ?? 0 })}
                  {flag.kind === 'shared_network' && (
                    <>
                      {' · '}
                      <bdi dir="ltr">{flag.subject}</bdi>
                    </>
                  )}
                  {(flag.kind === 'shared_device' || flag.kind === 'referral_same_device') && (
                    <> · {t('devices.device', { id: flag.subject })}</>
                  )}
                </p>
                {flag.accounts.length > 0 && (
                  <ul className="flex flex-wrap gap-x-4">
                    {flag.accounts.map((account) => (
                      <li key={account.id}>{person(account)}</li>
                    ))}
                  </ul>
                )}
                {flag.review ? (
                  <p className="text-sm text-muted-foreground" data-testid="device-flag-review">
                    {t('devices.reviewed', { email: flag.review.reviewed_by })} ·{' '}
                    {time(flag.review.reviewed_at)} · <bdi>{flag.review.reason}</bdi>
                  </p>
                ) : (
                  <ReviewFlagForm userId={userId} kind={flag.kind} subject={flag.subject} />
                )}
              </div>
            ))}
          </div>
          {report.devices.length === 0 ? (
            <p className="text-muted-foreground" data-testid="no-devices">
              {t('devices.none')}
            </p>
          ) : (
            <ul className="divide-y" data-testid="device-list">
              {report.devices.map((device) => (
                <li key={device.id} className="flex flex-col gap-1 py-3" data-testid="device">
                  <span className="font-semibold">
                    {t('devices.device', { id: String(device.id) })}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {t('devices.firstSeen')} {time(device.first_seen_at)} · {t('devices.lastSeen')}{' '}
                    {time(device.last_seen_at)}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {t('devices.ip')}: <bdi dir="ltr">{device.ip ?? '—'}</bdi>
                    {device.country && (
                      <>
                        {' · '}
                        {t('devices.country')}: <bdi dir="ltr">{device.country}</bdi>
                      </>
                    )}
                    {device.fingerprint && (
                      <>
                        {' · '}
                        {t('devices.fingerprint')}:{' '}
                        <bdi dir="ltr">{device.fingerprint.slice(0, 12)}</bdi>
                      </>
                    )}
                  </span>
                  <span className="text-sm">
                    {device.others.length === 0 ? (
                      t('devices.alone')
                    ) : (
                      <>
                        {t('devices.others')}:{' '}
                        {device.others.map((other, index) => (
                          <span key={other.id}>
                            {index > 0 && ', '}
                            {person(other)}
                          </span>
                        ))}
                      </>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {report.networks.length > 0 && (
            <div className="flex flex-col gap-1">
              <h3 className="font-semibold">{t('devices.networks')}</h3>
              <ul>
                {report.networks.map((network) => (
                  <li key={network.ip}>
                    <bdi dir="ltr">{network.ip}</bdi> ·{' '}
                    {t('devices.networkAccounts', { count: network.accounts })}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

function Card({ title, id, children }: { title: string; id: string; children: ReactNode }) {
  const headingId = `subscriber-${id}`;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3 rounded-xl bg-card p-4">
      <h2 id={headingId} className="text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

function List({
  title,
  empty,
  t,
  children,
}: {
  title: string;
  empty: boolean;
  t: T;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      {empty ? (
        <p className="text-muted-foreground">{t('lists.empty')}</p>
      ) : (
        <>
          {children}
          <p className="text-sm text-muted-foreground">{t('lists.latest')}</p>
        </>
      )}
    </section>
  );
}
