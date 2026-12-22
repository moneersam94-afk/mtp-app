import { describe, expect, it } from 'vitest';

import {
  historyArguments,
  historySearch,
  readHistoryFilter,
  statementCsv,
  type HistoryRow,
} from './history';

describe('readHistoryFilter', () => {
  it('includes personal margin and settlement entries without exposing house-only categories', () => {
    for (const category of ['position', 'position_result'])
      expect(readHistoryFilter({ category }).category).toBe(category);
    expect(readHistoryFilter({ category: 'house' }).category).toBeNull();
  });
  it('reads a category, a period and a page', () => {
    expect(
      readHistoryFilter({
        category: 'deposit',
        from: '2026-12-01',
        to: '2026-12-31',
        before: '42',
      }),
    ).toEqual({
      category: 'deposit',
      period: 'custom',
      from: '2026-12-01',
      to: '2026-12-31',
      before: 42,
    });
  });

  it('leaves out anything malformed instead of guessing', () => {
    expect(
      readHistoryFilter({
        category: 'platform',
        from: '2026-02-30',
        to: 'yesterday',
        before: '-1',
      }),
    ).toEqual({ category: null, period: 'custom', from: null, to: null, before: null });
    expect(readHistoryFilter({ before: '0' }).before).toBeNull();
    expect(readHistoryFilter({ category: ['deposit', 'withdrawal'] }).category).toBe('deposit');
  });

  it('reads no period as all time', () => {
    expect(readHistoryFilter({})).toEqual({
      category: null,
      period: null,
      from: null,
      to: null,
      before: null,
    });
    expect(readHistoryFilter({ period: 'forever' })).toMatchObject({ period: null, from: null });
  });

  it('works out a named period in UTC days, and ignores days sent with it', () => {
    // 00:30 on 1 March in UTC; still 28 February in the Americas.
    const now = new Date('2026-03-01T00:30:00Z');
    const read = (period: string) =>
      readHistoryFilter({ period, from: '2020-01-01', to: '2020-01-02' }, now);
    expect(read('this_month')).toMatchObject({ from: '2026-03-01', to: '2026-03-01' });
    expect(read('last_month')).toMatchObject({ from: '2026-02-01', to: '2026-02-28' });
    expect(read('last_30_days')).toMatchObject({ from: '2026-01-31', to: '2026-03-01' });
    expect(read('last_90_days')).toMatchObject({ from: '2025-12-02', to: '2026-03-01' });
    expect(read('this_year')).toMatchObject({ from: '2026-01-01', to: '2026-03-01' });
    // Last month across a year, and a leap February.
    expect(
      readHistoryFilter({ period: 'last_month' }, new Date('2027-01-15T12:00:00Z')),
    ).toMatchObject({ from: '2026-12-01', to: '2026-12-31' });
    expect(
      readHistoryFilter({ period: 'last_month' }, new Date('2028-03-10T12:00:00Z')),
    ).toMatchObject({ from: '2028-02-01', to: '2028-02-29' });
  });

  it('reads a custom period with its days, or none', () => {
    expect(readHistoryFilter({ period: 'custom', from: '2026-12-01' })).toMatchObject({
      period: 'custom',
      from: '2026-12-01',
      to: null,
    });
    expect(readHistoryFilter({ period: 'custom' })).toMatchObject({ from: null, to: null });
  });

  it('puts a reversed period the right way round', () => {
    expect(readHistoryFilter({ from: '2026-12-31', to: '2026-12-01' })).toMatchObject({
      from: '2026-12-01',
      to: '2026-12-31',
    });
  });
});

describe('historyArguments', () => {
  it('turns days into UTC times, the last day included', () => {
    expect(
      historyArguments(
        {
          category: 'deposit',
          period: 'custom',
          from: '2026-12-01',
          to: '2026-12-31',
          before: 9,
        },
        50,
      ),
    ).toEqual({
      p_category: 'deposit',
      p_from: '2026-12-01T00:00:00Z',
      p_to: '2027-01-01T00:00:00.000Z',
      p_before: 9,
      p_limit: 50,
    });
    expect(
      historyArguments({ category: null, period: null, from: null, to: null, before: null }, 10),
    ).toEqual({ p_limit: 10 });
  });
});

describe('historySearch', () => {
  it('keeps the filter and changes only what is asked', () => {
    const filter = {
      category: 'deposit' as const,
      period: 'custom' as const,
      from: '2026-12-01',
      to: null,
      before: 77,
    };
    expect(historySearch(filter)).toBe('?category=deposit&period=custom&from=2026-12-01&before=77');
    expect(historySearch(filter, { before: null })).toBe(
      '?category=deposit&period=custom&from=2026-12-01',
    );
    expect(
      historySearch({ category: null, period: null, from: null, to: null, before: null }),
    ).toBe('');
  });

  it('carries a named period by name, so it is worked out again on the next visit', () => {
    const filter = readHistoryFilter({ period: 'last_30_days' }, new Date('2026-12-11T09:00:00Z'));
    expect(historySearch(filter)).toBe('?period=last_30_days');
  });
});

describe('statementCsv', () => {
  const row = (overrides: Partial<HistoryRow> = {}): HistoryRow => ({
    entry_id: 1,
    created_at: '2026-12-04T10:00:00+00:00',
    type: 'deposit',
    category: 'deposit',
    account: 'available',
    amount: '100.000000',
    tx_hash: '0x' + 'ab'.repeat(32),
    ...overrides,
  });

  it('writes every amount exactly, with a header and a byte-order mark', () => {
    const csv = statementCsv([
      row(),
      row({ amount: '-0.500000', category: 'correction', type: 'correction', tx_hash: null }),
    ]);
    expect(csv.startsWith('﻿time_utc,category,type,balance,amount_usdt,transaction\r\n')).toBe(
      true,
    );
    expect(csv).toContain('"100.000000"');
    expect(csv).toContain('"-0.500000"');
    expect(csv).toContain(`"0x${'ab'.repeat(32)}"`);
    expect(csv.trim().split('\r\n')).toHaveLength(3);
  });

  it('never lets a spreadsheet run a formula, and keeps quotes intact', () => {
    const csv = statementCsv([row({ type: '=HYPERLINK("x")', account: '+1', category: '@a' })]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain(`"'+1"`);
    expect(csv).toContain(`"'@a"`);
  });
});
