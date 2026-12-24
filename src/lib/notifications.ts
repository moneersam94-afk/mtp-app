import { InvalidAmountError, parseUsdt } from './money/index.ts';
import { formatUsdt } from './money/format.ts';

/**
 * The notification catalog as the app knows it (task 1.10a). The database's
 * public.notification_events is the source of truth; a test checks this list against the
 * migration, and that every event has a title and a text in both languages.
 */
export const notificationEvents = [
  'security.email_code',
  'security.password_set',
  'security.password_changed',
  'security.google_linked',
  'security.google_unlinked',
  'security.two_factor_on',
  'security.two_factor_off',
  'security.passkey_registered',
  'security.passkey_renamed',
  'security.passkey_deleted',
  'security.wallet_linked',
  'security.wallet_changed',
  'security.wallet_unlinked',
  'account.suspended',
  'account.unsuspended',
  'account.signed_out',
  'account.email_changed',
  'account.email_changed_old',
  'account.username_changed',
  'account.withdrawals_held',
  'account.balance_adjusted',
  'account.closed',
  'account.reopened',
  'account.message',
  'announcement.broadcast',
  'kyc.approved',
  'kyc.rejected',
  'kyc.revoked',
  'withdrawal.address_approved',
  'withdrawal.address_set',
  'withdrawal.address_revoked',
  'withdrawal.address_rejected',
  'deposit.credited',
  'deposit.held',
  'deposit.released',
  'withdrawal.requested',
  'withdrawal.approved',
  'withdrawal.rejected',
  'withdrawal.sent',
  'trade.corrected',
  'referral.share_corrected',
  'trade.new',
  'trade.auto_joined',
  'trade.auto_skipped',
  'trade.limits_changed',
  'trade.closed',
  'trade.cancelled',
  'referral.share',
  'level.upgraded',
  'level.downgrade_notice',
  'level.downgraded',
  'rank.upgraded',
  'rank.downgrade_notice',
  'rank.downgraded',
  'referral.join_reward',
  'referral.join_reward_released',
  'referral.join_reward_reversed',
  'referral.share_reversed',
  'admin.withdrawal_problem',
  'challenge.won',
  'challenge.prize_pending',
  'challenge.prize_released',
  'challenge.prize_cancelled',
  'admin.challenge_repeated',
  'demo.auto_joined',
  'demo.auto_skipped',
  'demo.trade_closed',
  'demo.trade_cancelled',
  'demo.position_closed',
  'demo.order_filled',
  'demo.order_expired',
  'competition.ended',
  'competition.won',
  'competition.prize_pending',
  'competition.prize_released',
  'competition.prize_cancelled',
  'admin.competition_review',
  'admin.competition_repeated',
  'board.won',
  'board.prize_pending',
  'board.prize_released',
  'board.prize_cancelled',
  'admin.board_review',
  'admin.board_repeated',
  'admin.house_outage',
  'admin.house_limit',
  'admin.house_check',
  'admin.casino_reserve',
  'admin.casino_check',
  'admin.casino_flag',
  'casino.correction',
  'house.position_closed',
  'house.margin_call',
  'house.order_filled',
  'house.order_expired',
  'house.order_cancelled',
  'house.correction',
  'academy.task_done',
  'support.replied',
  'support.closed',
  'admin.support_ticket',
  'admin.support_reply',
] as const;
export type NotificationEvent = (typeof notificationEvents)[number];

/** The categories a person can filter by, in the order they are shown. */
export const notificationCategories = [
  'security',
  'money',
  'support',
  'trades',
  'team',
  'levels',
  'academy',
  'demo',
  'announcements',
  'admin',
] as const;
export type NotificationCategory = (typeof notificationCategories)[number];

/** The categories on the preferences screen; admin alerts are not a subscriber's choice. */
export const preferenceCategories = notificationCategories.filter((c) => c !== 'admin');
export const notificationChannels = ['in_app', 'email', 'push'] as const;
export type NotificationChannel = (typeof notificationChannels)[number];

/** The page size of the center; the database allows up to 100. */
export const NOTIFICATION_PAGE_SIZE = 30;

export const isNotificationEvent = (value: string): value is NotificationEvent =>
  (notificationEvents as readonly string[]).includes(value);

export const isNotificationCategory = (value: unknown): value is NotificationCategory =>
  typeof value === 'string' && (notificationCategories as readonly string[]).includes(value);

/** Plain text values for a message; times are passed apart, to be shown in local time. */
export type NotificationParts = {
  values: Record<string, string | number>;
  /** A moment the text mentions, for the <when></when> tag. */
  when: string | null;
  /** Where the notification leads. */
  href: string | null;
};

const text = (payload: Record<string, unknown>, key: string): string =>
  typeof payload[key] === 'string' ? (payload[key] as string).trim() : '';

/**
 * A market price as the database writes it ("97123.4500000000"), as the person reads it:
 * "97,123.45". Isolated left to right; a malformed one shows as a dash.
 */
export function priceText(value: unknown): string {
  if (typeof value !== 'string' || !/^\d+(\.\d+)?$/.test(value)) return '—';
  const [whole = '0', fraction = ''] = value.split('.');
  const cut = fraction.replace(/0+$/, '').padEnd(2, '0');
  return `\u2066${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${cut}\u2069`;
}

/** An amount as the person reads it; a malformed one shows as a dash, never as zero. */
export function amountText(value: unknown, signed = false): string {
  if (typeof value !== 'string') return '—';
  try {
    const { text: digits, sign } = formatUsdt(parseUsdt(value));
    if (!signed) return digits;
    return sign === 'negative' ? `−${digits}` : sign === 'positive' ? `+${digits}` : digits;
  } catch (error) {
    if (error instanceof InvalidAmountError) return '—';
    throw error;
  }
}

/** A percentage as sent by the database (for example "-2.5"), with its sign. */
function percentText(value: unknown): string {
  if (typeof value !== 'string' || !/^-?\d+(\.\d+)?$/.test(value)) return '—';
  const trimmed = value.includes('.') ? value.replace(/\.?0+$/, '') : value;
  return trimmed.startsWith('-') ? `−${trimmed.slice(1)}` : `+${trimmed}`;
}

/** A place on a board (1 to 50), or a dash. */
const placeOf = (value: unknown): string | number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : '—';

/** Which monthly board a notice is about; anything else reads as the academy board. */
const boardOf = (value: unknown): 'referral' | 'academy' =>
  value === 'referral' ? 'referral' : 'academy';

/** An investment level as the database names it; anything else reads as Bronze. */
const levelOf = (value: unknown): string =>
  value === 'silver' || value === 'gold' || value === 'platinum' || value === 'diamond'
    ? value
    : 'bronze';

/** A team rank as the database names it; anything else reads as Member. */
const rankOf = (value: unknown): string =>
  value === 'ambassador' || value === 'gold_ambassador' || value === 'partner' ? value : 'member';

/** A board's month as the database sends it ("2026-12"), isolated left to right. */
const monthOf = (value: unknown): string =>
  typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? `\u2066${value}\u2069` : '—';

/** A lesson a notice is about, or the academy when the id is missing. */
const lessonLink = (value: unknown): string =>
  typeof value === 'number' && Number.isInteger(value) && value > 0
    ? `/academy/lesson/${value}`
    : '/academy';

/** The support ticket a notice is about, or the support screen when the id is missing. */
const ticketLink = (value: unknown, base: '/account/support' | '/admin/support'): string =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 ? `${base}/${value}` : base;

/** A title written by the admin, kept apart from the text around it. */
const titled = (payload: Record<string, unknown>, key: string): string => {
  const value = text(payload, key);
  return value ? `\u2068${value}\u2069` : '—';
};

const moment = (value: unknown): string | null =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null;

const links: Partial<Record<string, string>> = {
  security: '/account/settings/security',
  account: '/account/settings',
  kyc: '/account/settings/identity',
  deposit: '/real/wallet',
  withdrawal: '/real/wallet',
  trade: '/real/trades',
  referral: '/account/team',
  level: '/account/levels',
  rank: '/account/team',
  challenge: '/challenges',
  demo: '/demo/trades',
  competition: '/demo/competition',
  admin: '/admin/withdrawals',
  house: '/real/trading',
};

/**
 * The values a notification's text needs, taken from what the database stored with it.
 * Anything missing or malformed shows as a dash; the text itself never comes from the
 * payload, so a notification cannot carry markup or links of its own.
 */
export function notificationParts(event: string, raw: unknown): NotificationParts {
  const payload =
    typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const reason = text(payload, 'reason') || '—';
  const ticketHref =
    event === 'admin.support_ticket' || event === 'admin.support_reply'
      ? ticketLink(payload.ticket_id, '/admin/support')
      : event.startsWith('support.')
        ? ticketLink(payload.ticket_id, '/account/support')
        : null;
  const href =
    ticketHref ??
    (event === 'account.message' || event === 'announcement.broadcast'
      ? '/account/notifications'
      : event === 'account.balance_adjusted'
        ? '/real/wallet'
        : event === 'admin.challenge_repeated'
          ? '/admin/challenges'
          : event === 'admin.competition_review' || event === 'admin.competition_repeated'
            ? '/admin/competitions'
            : event === 'admin.board_review' || event === 'admin.board_repeated'
              ? '/admin/boards'
              : event === 'admin.house_outage' ||
                  event === 'admin.house_limit' ||
                  event === 'admin.house_check'
                ? '/admin/house'
                : event === 'admin.casino_reserve' ||
                    event === 'admin.casino_check' ||
                    event === 'admin.casino_flag'
                  ? '/admin/casino'
                  : event === 'academy.task_done'
                    ? lessonLink(payload.lesson_id)
                    : event.startsWith('board.')
                      ? boardOf(payload.board) === 'referral'
                        ? '/account/team'
                        : '/academy'
                      : event === 'demo.position_closed' ||
                          event === 'demo.order_filled' ||
                          event === 'demo.order_expired'
                        ? '/demo/trading'
                        : (links[event.split('.')[0] ?? ''] ?? null));
  const parts = (values: NotificationParts['values'], when: unknown = null): NotificationParts => ({
    values,
    when: moment(when),
    href,
  });

  switch (event) {
    case 'account.suspended':
      return parts({ hasEnd: moment(payload.ends_at) ? 'yes' : 'no' }, payload.ends_at);
    case 'account.email_changed':
    case 'account.email_changed_old':
      return parts({ email: titled(payload, 'email') });
    case 'account.username_changed':
      return parts({ username: titled(payload, 'username') });
    case 'account.withdrawals_held':
      return parts({}, payload.until);
    case 'account.balance_adjusted':
      return parts({
        direction: text(payload, 'direction') === 'debit' ? 'debit' : 'credit',
        amount: amountText(payload.amount),
        reason,
      });
    case 'account.message':
    case 'announcement.broadcast':
      return parts({ title: titled(payload, 'title'), body: text(payload, 'body') || '—' });
    // A freeze lifted over a trading suspension: that suspension still stands.
    case 'account.unsuspended':
      return parts(
        {
          still: payload.still_suspended === true ? 'yes' : 'no',
          hasEnd: moment(payload.ends_at) ? 'yes' : 'no',
        },
        payload.ends_at,
      );
    case 'kyc.rejected':
    case 'kyc.revoked':
    case 'withdrawal.address_rejected':
      return parts({ reason });
    case 'withdrawal.address_set':
      return parts({ address: titled(payload, 'address') }, payload.frozen_until);
    case 'withdrawal.address_revoked':
      return parts({ address: titled(payload, 'address') });
    case 'withdrawal.address_approved':
      return parts(
        { hasFreeze: moment(payload.frozen_until) ? 'yes' : 'no' },
        payload.frozen_until,
      );
    case 'deposit.credited':
    case 'deposit.released':
    case 'trade.auto_joined':
    case 'trade.cancelled':
      return parts({ amount: amountText(payload.amount) });
    case 'deposit.held':
      return parts({ amount: amountText(payload.amount), reason: text(payload, 'reason') });
    case 'withdrawal.requested':
      return parts({
        amount: amountText(payload.amount),
        fee: amountText(payload.fee),
        net: amountText(payload.net),
      });
    case 'withdrawal.approved':
    case 'withdrawal.sent':
      return parts({ net: amountText(payload.net) });
    case 'withdrawal.rejected':
      return parts({ net: amountText(payload.net), reason });
    case 'trade.corrected':
      return parts({
        percent: percentText(payload.result_percent),
        change: amountText(payload.change, true),
      });
    case 'referral.share_corrected':
      return parts({
        generation: Number(payload.generation) === 2 ? 'second' : 'first',
        change: amountText(payload.change, true),
      });
    case 'trade.new':
      return parts(
        { code: text(payload, 'code') || '—', instrument: text(payload, 'instrument') || '—' },
        payload.closes_at,
      );
    case 'trade.auto_skipped':
      return parts({ reason: text(payload, 'reason') });
    case 'trade.limits_changed':
      return parts({
        cap: amountText(payload.cap),
        stopLoss: text(payload, 'stop_loss_level') || '—',
        maxLoss: text(payload, 'max_loss_percent') || '—',
      });
    case 'trade.closed':
      return parts({
        percent: percentText(payload.result_percent),
        returned: amountText(payload.returned),
      });
    case 'referral.share':
      return parts({
        generation: Number(payload.generation) === 2 ? 'second' : 'first',
        amount: amountText(payload.amount),
      });
    case 'level.upgraded':
    case 'level.downgraded':
      return parts({ level: levelOf(payload.level) });
    case 'level.downgrade_notice':
      return parts(
        { level: levelOf(payload.level), toLevel: levelOf(payload.to_level) },
        payload.downgrade_at,
      );
    case 'rank.upgraded':
    case 'rank.downgraded':
      return parts({ rank: rankOf(payload.rank) });
    case 'rank.downgrade_notice':
      return parts(
        { rank: rankOf(payload.rank), toRank: rankOf(payload.to_rank) },
        payload.downgrade_at,
      );
    case 'referral.join_reward':
      return parts({ amount: amountText(payload.amount) }, payload.release_at);
    case 'referral.join_reward_released':
    case 'referral.join_reward_reversed':
    case 'referral.share_reversed':
      return parts({ amount: amountText(payload.amount) });
    case 'challenge.won':
    case 'challenge.prize_released':
      return parts({ amount: amountText(payload.amount) });
    case 'challenge.prize_pending':
      return parts({ amount: amountText(payload.amount) }, payload.expires_at);
    case 'challenge.prize_cancelled':
      return parts({
        amount: amountText(payload.amount),
        reason: text(payload, 'reason') === 'expired' ? 'expired' : 'cancelled',
      });
    case 'academy.task_done':
      return parts({ titleAr: titled(payload, 'title_ar'), titleEn: titled(payload, 'title_en') });
    case 'admin.challenge_repeated':
    case 'admin.competition_repeated':
      return parts({}, payload.starts_at);
    case 'competition.ended':
      return parts({ percent: percentText(payload.return_percent) });
    case 'competition.won':
    case 'competition.prize_released':
      return parts({ amount: amountText(payload.amount), place: placeOf(payload.place) });
    case 'competition.prize_pending':
      return parts(
        { amount: amountText(payload.amount), place: placeOf(payload.place) },
        payload.expires_at,
      );
    case 'competition.prize_cancelled':
      return parts({
        amount: amountText(payload.amount),
        reason: text(payload, 'reason') === 'expired' ? 'expired' : 'cancelled',
      });
    case 'board.won':
    case 'board.prize_released':
      return parts({
        board: boardOf(payload.board),
        month: monthOf(payload.month),
        amount: amountText(payload.amount),
        place: placeOf(payload.place),
      });
    case 'board.prize_pending':
      return parts(
        {
          board: boardOf(payload.board),
          month: monthOf(payload.month),
          amount: amountText(payload.amount),
          place: placeOf(payload.place),
        },
        payload.expires_at,
      );
    case 'board.prize_cancelled':
      return parts({
        board: boardOf(payload.board),
        month: monthOf(payload.month),
        amount: amountText(payload.amount),
        reason: text(payload, 'reason') === 'expired' ? 'expired' : 'cancelled',
      });
    case 'support.replied':
    case 'support.closed':
    case 'admin.support_ticket':
    case 'admin.support_reply':
      return parts({ subject: titled(payload, 'subject') });
    case 'admin.board_review':
    case 'admin.board_repeated':
      return parts({ board: boardOf(payload.board), month: monthOf(payload.month) });
    case 'demo.auto_joined':
    case 'demo.trade_cancelled':
      return parts({
        amount: amountText(payload.amount),
        instrument: text(payload, 'instrument') || '—',
      });
    case 'demo.auto_skipped':
      return parts({
        reason: text(payload, 'reason') === 'below_min' ? 'below_min' : 'other',
        instrument: text(payload, 'instrument') || '—',
      });
    case 'demo.trade_closed':
      return parts({
        percent: percentText(payload.result_percent),
        net: amountText(payload.net, true),
        instrument: text(payload, 'instrument') || '—',
      });
    case 'demo.position_closed': {
      const why = text(payload, 'reason');
      return parts({
        reason: why === 'stop_loss' || why === 'take_profit' ? why : 'stop_out',
        pnl: amountText(payload.pnl, true),
        instrument: text(payload, 'instrument') || '—',
      });
    }
    case 'demo.order_filled':
      return parts({
        instrument: text(payload, 'instrument') || '—',
        price: priceText(payload.price),
      });
    case 'demo.order_expired':
      return parts({
        instrument: text(payload, 'instrument') || '—',
        amount: amountText(payload.amount),
      });
    case 'admin.house_limit': {
      const kind = text(payload, 'kind');
      const level = text(payload, 'level');
      return parts({
        kind: ['exposure', 'total_exposure', 'solvency'].includes(kind) ? kind : 'reserve',
        level: level === 'warning' || level === 'limit' ? level : 'kill',
        instrument: text(payload, 'instrument') || '—',
      });
    }
    case 'admin.house_check': {
      const problem = text(payload, 'problem');
      return parts({
        problem: ['unrealised', 'reserve_negative'].includes(problem) ? problem : 'segregation',
        day: text(payload, 'day') || '—',
      });
    }
    case 'admin.casino_reserve':
      return parts({
        drop: text(payload, 'drop_percent') || '—',
        paused: payload.paused === true ? 'yes' : 'no',
      });
    case 'admin.casino_check':
      return parts({
        game: text(payload, 'game') || '—',
        day: text(payload, 'day') || '—',
        rtp: text(payload, 'rtp') || '—',
        expected: text(payload, 'expected') || '—',
      });
    case 'admin.casino_flag':
      return parts({
        kind: text(payload, 'kind') || '—',
        username: text(payload, 'username') || '—',
      });
    case 'casino.correction': {
      const difference = text(payload, 'difference');
      return parts({
        direction: difference.startsWith('-') ? 'debit' : 'credit',
        amount: amountText(payload.moved),
        reason: text(payload, 'reason') || '—',
      });
    }
    case 'house.correction': {
      const difference = text(payload, 'difference');
      const moved = text(payload, 'moved');
      const none = !/[1-9]/.test(moved);
      return parts({
        direction: none ? 'none' : difference.startsWith('-') ? 'debit' : 'credit',
        amount: amountText(payload.moved),
        instrument: text(payload, 'instrument') || '—',
        reason: text(payload, 'reason') || '—',
      });
    }
    case 'house.position_closed': {
      const why = text(payload, 'reason');
      return parts({
        reason: why === 'stop_loss' || why === 'take_profit' ? why : 'stop_out',
        pnl: amountText(payload.pnl, true),
        instrument: text(payload, 'instrument') || '—',
      });
    }
    case 'house.margin_call':
      return parts({
        instrument: text(payload, 'instrument') || '—',
        percent: /^\d+(\.\d+)?$/.test(text(payload, 'percent')) ? text(payload, 'percent') : '—',
        price: priceText(payload.stop_out_price),
      });
    case 'house.order_filled':
      return parts({
        instrument: text(payload, 'instrument') || '—',
        price: priceText(payload.price),
      });
    case 'house.order_expired':
    case 'house.order_cancelled':
      return parts({
        instrument: text(payload, 'instrument') || '—',
        amount: amountText(payload.amount),
      });
    case 'admin.withdrawal_problem':
      return parts({ problem: text(payload, 'problem') });
    case 'admin.house_outage':
      return parts(
        { instrument: text(payload, 'instrument') || '—', problem: text(payload, 'problem') },
        payload.started_at,
      );
    default:
      return parts({});
  }
}
