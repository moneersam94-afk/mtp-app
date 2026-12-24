import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import ar from '../../messages/ar.json';
import en from '../../messages/en.json';

import {
  amountText,
  notificationCategories,
  notificationEvents,
  notificationParts,
} from './notifications';

// Every migration that adds events to the catalog.
const migration = [
  '20261218100000_notifications.sql',
  '20261219100000_passwords.sql',
  '20261222100000_challenge_payouts.sql',
  '20261226100000_demo.sql',
  '20261227100000_demo_trading.sql',
  '20261228100000_demo_orders.sql',
  '20261229100000_competitions.sql',
  '20261230100000_monthly_boards.sql',
  '20261231100000_lesson_tasks.sql',
  '20270102100000_support_tickets.sql',
  '20270111100000_house_prices.sql',
  '20270113100000_house_engine.sql',
  '20270114100000_house_limits.sql',
  '20270115100000_house_admin.sql',
  '20270118100000_passkeys.sql',
  '20270119100000_web3_wallets.sql',
  '20270130100000_casino_real.sql',
  '20270131110000_casino_oversight.sql',
  '20270202100000_level_engine.sql',
  '20270202110000_rank_engine.sql',
  '20270202120000_joining_reward.sql',
  '20270210100000_admin_account_freeze.sql',
  '20270211100000_admin_account_security.sql',
  '20270212100000_admin_withdrawal_address.sql',
  '20270213100000_admin_subscriber_overview.sql',
  '20270214100000_admin_balance_adjustment.sql',
  '20270215100000_admin_account_closure.sql',
]
  .map((name) =>
    readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8'),
  )
  .join('\n');
const seeded = [
  ...migration.matchAll(
    /^ {2}\('([a-z_]+\.[a-z_]+)', '([a-z_]+)', (?:true|false), (?:true|false)(?:, (?:true|false))?\)/gm,
  ),
];

describe('notification catalog', () => {
  it('lists the same events as the database', () => {
    expect(seeded.map(([, event]) => event).sort()).toEqual([...notificationEvents].sort());
  });

  it('knows every category the database uses', () => {
    for (const [, , category] of seeded) expect(notificationCategories).toContain(category);
  });

  it.each([
    ['ar', ar],
    ['en', en],
  ])('has a title and a text for every event in %s', (_locale, messages) => {
    const events = messages.notifications.events as Record<string, Record<string, unknown>>;
    for (const event of [...notificationEvents, 'unknown.x']) {
      const [group = '', name = ''] = event.split('.');
      const entry = (event === 'unknown.x' ? events.unknown : events[group]?.[name]) as
        { title?: string; body?: string } | undefined;
      expect(entry?.title, event).toMatch(/\S/);
      expect(entry?.body, event).toMatch(/\S/);
    }
  });

  it.each([
    ['ar', ar],
    ['en', en],
  ])('names every category in %s', (_locale, messages) => {
    for (const category of notificationCategories) {
      expect(messages.notifications.categories[category], category).toMatch(/\S/);
    }
  });
});

describe('notificationParts', () => {
  it('formats amounts exactly, without rounding', () => {
    expect(notificationParts('deposit.credited', { amount: '1042.500001' }).values).toEqual({
      amount: '1,042.500001',
    });
  });

  it('shows a dash for a missing or malformed amount, never zero', () => {
    expect(amountText(undefined)).toBe('—');
    expect(amountText('1e5')).toBe('—');
    expect(amountText(12)).toBe('—');
  });

  it('signs a correction', () => {
    expect(
      notificationParts('trade.corrected', { change: '-3.5', result_percent: '-1.250' }).values,
    ).toEqual({ change: '−3.50', percent: '−1.25' });
    expect(
      notificationParts('referral.share_corrected', { change: '2', generation: 2 }).values,
    ).toEqual({ change: '+2.00', generation: 'second' });
  });

  it("shows a demo order's price and margin, and links to demo trading", () => {
    const filled = notificationParts('demo.order_filled', {
      instrument: 'BTC/USDT',
      price: '97123.4500000000',
    });
    expect(filled.values).toEqual({ instrument: 'BTC/USDT', price: '\u206697,123.45\u2069' });
    expect(filled.href).toBe('/demo/trading');
    expect(
      notificationParts('demo.order_expired', { instrument: 'ETH/USDT', amount: '100.000000' })
        .values,
    ).toEqual({ instrument: 'ETH/USDT', amount: '100.00' });
    expect(notificationParts('demo.order_filled', { price: '1e3' }).values.price).toBe('—');
  });

  it('passes a moment apart, to be shown in local time', () => {
    const iso = '2026-12-20T10:00:00+00:00';
    expect(notificationParts('account.suspended', { ends_at: iso })).toMatchObject({
      values: { hasEnd: 'yes' },
      when: iso,
    });
    expect(notificationParts('account.suspended', { ends_at: null })).toMatchObject({
      values: { hasEnd: 'no' },
      when: null,
    });
    expect(
      notificationParts('account.unsuspended', { still_suspended: true, ends_at: iso }),
    ).toMatchObject({ values: { still: 'yes', hasEnd: 'yes' }, when: iso });
    expect(notificationParts('account.unsuspended', {})).toMatchObject({
      values: { still: 'no' },
      when: null,
    });
  });

  it('leads to a fixed screen, never to a link from the payload', () => {
    expect(notificationParts('withdrawal.sent', { href: 'https://example.com' }).href).toBe(
      '/real/wallet',
    );
    expect(notificationParts('trade.new', {}).href).toBe('/real/trades');
    expect(notificationParts('kyc.approved', {}).href).toBe('/account/settings/identity');
    expect(notificationParts('support.replied', { ticket_id: 7 }).href).toBe('/account/support/7');
    expect(notificationParts('support.closed', {}).href).toBe('/account/support');
    expect(notificationParts('admin.support_ticket', { ticket_id: 7 }).href).toBe(
      '/admin/support/7',
    );
    expect(notificationParts('admin.support_reply', { ticket_id: '7' }).href).toBe(
      '/admin/support',
    );
    expect(notificationParts('security.password_changed', {}).href).toBe(
      '/account/settings/security',
    );
    expect(notificationParts('unknown.x', {}).href).toBeNull();
  });

  it('copes with a payload that is not an object', () => {
    expect(notificationParts('deposit.credited', null).values).toEqual({ amount: '—' });
    expect(notificationParts('deposit.credited', ['x']).values).toEqual({ amount: '—' });
  });
});
