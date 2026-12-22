import { describe, expect, it } from 'vitest';

import { countCopyRows } from './copy-counts';

describe('countCopyRows', () => {
  it('counts the rows of each COPY block', async () => {
    const dump = [
      'SET statement_timeout = 0;',
      'COPY "public"."ledger_entries" ("id", "amount") FROM stdin;',
      '1\t10.000000',
      '2\t-10.000000',
      '\\.',
      '',
      'COPY "auth"."users" ("id") FROM stdin;',
      '\\.',
      "SELECT pg_catalog.setval('public.seq', 2, true);",
    ];
    expect([...(await countCopyRows(dump))]).toEqual([
      ['"public"."ledger_entries"', 2],
      ['"auth"."users"', 0],
    ]);
  });

  it('refuses a dump that stops in the middle of a table', async () => {
    await expect(countCopyRows(['COPY "public"."t" ("id") FROM stdin;', '1'])).rejects.toThrow(
      /cut short/,
    );
  });
});
