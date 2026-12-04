import { describe, expect, it } from 'vitest';

import {
  historyArguments,
  historySearch,
  readHistoryFilter,
  statementCsv,
  type HistoryRow,
} from './history';

describe('readHistoryFilter', () => {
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
    ).toEqual({ category: null, from: null, to: null, before: null });
    expect(readHistoryFilter({ before: '0' }).before).toBeNull();
    expect(readHistoryFilter({ category: ['deposit', 'withdrawal'] }).category).toBe('deposit');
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
        { category: 'deposit', from: '2026-12-01', to: '2026-12-31', before: 9 },
        50,
      ),
    ).toEqual({
      p_category: 'deposit',
      p_from: '2026-12-01T00:00:00Z',
      p_to: '2027-01-01T00:00:00.000Z',
      p_before: 9,
      p_limit: 50,
    });
    expect(historyArguments({ category: null, from: null, to: null, before: null }, 10)).toEqual({
      p_limit: 10,
    });
  });
});

describe('historySearch', () => {
  it('keeps the filter and changes only what is asked', () => {
    const filter = { category: 'deposit' as const, from: '2026-12-01', to: null, before: 77 };
    expect(historySearch(filter)).toBe('?category=deposit&from=2026-12-01&before=77');
    expect(historySearch(filter, { before: null })).toBe('?category=deposit&from=2026-12-01');
    expect(historySearch({ category: null, from: null, to: null, before: null })).toBe('');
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
