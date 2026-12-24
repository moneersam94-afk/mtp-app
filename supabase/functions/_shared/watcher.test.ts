import { describe, expect, it } from 'vitest';

import type { ChainDeposit, Fetch } from './chain.ts';
import { fakeChain, transfer } from './fake-chain.ts';
import { BLOCKS_PER_RANGE, runWatcher, SETTLE_BLOCKS, type WatcherStore } from './watcher.ts';

const ours = '0x' + 'a'.repeat(40);
const usdt = (whole: bigint) => whole * 10n ** 18n;
/** The finalized block of a chain the watcher reads up to `block`. */
const upTo = (block: bigint) => block + SETTLE_BLOCKS;

/** A pretend database with the same rules as public.watcher_advance. */
function fakeStore(cursor: bigint | null, addresses = [ours]) {
  const state = { cursor, recorded: [] as ChainDeposit[] };
  const store: WatcherStore = {
    cursor: async () => state.cursor,
    addresses: async () => addresses,
    record: async (deposit) => {
      if (!state.recorded.some((known) => known.id === deposit.id)) state.recorded.push(deposit);
    },
    advance: async (from, to) => {
      const ok = state.cursor === from - 1n || (state.cursor === null && from === to + 1n);
      if (ok) state.cursor = to;
      return ok;
    },
  };
  return { store, state };
}

/** Two providers: each URL answers from its own fake chain. */
function providers(
  primary: ReturnType<typeof fakeChain>,
  secondary: ReturnType<typeof fakeChain>,
): Fetch {
  return (url, init) =>
    url === 'https://primary.test' ? primary.fetch(url, init) : secondary.fetch(url, init);
}

const run = (store: WatcherStore, fetcher: Fetch, hasTime?: () => boolean) =>
  runWatcher({
    store,
    ...(hasTime && { hasTime }),
    primaryRpc: 'https://primary.test',
    secondaryRpc: 'https://secondary.test',
    fetcher,
  });

describe('runWatcher', () => {
  it('starts at the newest finalized block and scans nothing older', async () => {
    const chain = fakeChain({
      finalized: upTo(1000n),
      logs: [transfer({ to: ours, units: usdt(50n), block: 900n, tx: 1, index: 0 })],
    });
    const { store, state } = fakeStore(null);
    expect(await run(store, providers(chain, chain))).toMatchObject({
      to: '1000',
      advanced: true,
      recorded: 0,
    });
    expect(state.cursor).toBe(1000n);
    expect(state.recorded).toEqual([]);
  });

  it('records what both providers agree on, then moves on', async () => {
    const logs = [
      transfer({ to: ours, units: usdt(50n), block: 1001n, tx: 1, index: 0 }),
      transfer({ to: ours, units: usdt(20n), block: 1010n, tx: 2, index: 5 }),
    ];
    const { store, state } = fakeStore(1000n);
    const result = await run(
      store,
      providers(
        fakeChain({ finalized: upTo(1050n), logs }),
        fakeChain({ finalized: upTo(1050n), logs }),
      ),
    );
    expect(result).toMatchObject({
      from: '1001',
      to: '1050',
      recorded: 2,
      disputed: [],
      advanced: true,
    });
    expect(state.recorded.map((deposit) => deposit.amount)).toEqual(['50', '20']);
    expect(state.cursor).toBe(1050n);
  });

  it('credits nothing a provider does not confirm, and reads the range again next time', async () => {
    const real = transfer({ to: ours, units: usdt(50n), block: 1001n, tx: 1, index: 0 });
    const invented = transfer({ to: ours, units: usdt(900n), block: 1002n, tx: 2, index: 0 });
    const { store, state } = fakeStore(1000n);
    const result = await run(
      store,
      providers(
        fakeChain({ finalized: upTo(1050n), logs: [real, invented] }),
        fakeChain({ finalized: upTo(1050n), logs: [real] }),
      ),
    );
    expect(result.disputed).toEqual([`0x${'2'.padStart(64, '0')}:0`]);
    expect(result.advanced).toBe(false);
    expect(state.recorded.map((deposit) => deposit.amount)).toEqual(['50']);
    expect(state.cursor).toBe(1000n);
  });

  it('credits nothing when the providers disagree on the amount', async () => {
    const { store, state } = fakeStore(1000n);
    await run(
      store,
      providers(
        fakeChain({
          finalized: upTo(1050n),
          logs: [transfer({ to: ours, units: usdt(50n), block: 1001n, tx: 1, index: 0 })],
        }),
        fakeChain({
          finalized: upTo(1050n),
          logs: [transfer({ to: ours, units: usdt(5000n), block: 1001n, tx: 1, index: 0 })],
        }),
      ),
    );
    expect(state.recorded).toEqual([]);
    expect(state.cursor).toBe(1000n);
  });

  it('ignores a fake USDT contract, even when both providers report it', async () => {
    const fake = transfer({
      to: ours,
      units: usdt(10_000n),
      block: 1001n,
      tx: 1,
      index: 0,
      contract: '0x' + 'c'.repeat(40),
    });
    const chain = fakeChain({ finalized: upTo(1050n), logs: [fake] });
    const { store, state } = fakeStore(1000n);
    await run(store, providers(chain, chain));
    expect(state.recorded).toEqual([]);
    expect(state.cursor).toBe(1050n);
  });

  it('reads only blocks both providers call final', async () => {
    const recent = transfer({ to: ours, units: usdt(50n), block: 1040n, tx: 1, index: 0 });
    const { store, state } = fakeStore(1000n);
    const result = await run(
      store,
      providers(
        fakeChain({ finalized: upTo(1050n), logs: [recent] }),
        fakeChain({ finalized: upTo(1030n), logs: [recent] }),
      ),
    );
    expect(result.to).toBe('1030');
    expect(state.recorded).toEqual([]);
    expect(state.cursor).toBe(1030n);
  });

  it('catches up range by range in one run, and misses nothing', async () => {
    const blocks = [1001n, 1500n, 1501n, 2000n, 2001n, 3210n];
    const logs = blocks.map((block, tx) =>
      transfer({ to: ours, units: usdt(5n), block, tx: tx + 1, index: 0 }),
    );
    const chain = fakeChain({ finalized: upTo(3210n), logs });
    const { store, state } = fakeStore(1000n);
    const result = await run(store, providers(chain, chain));
    expect(result).toMatchObject({ from: '1001', to: '3210', recorded: 6, behind: '0' });
    expect(state.recorded.map((deposit) => deposit.blockNumber)).toEqual(blocks);
    expect(state.cursor).toBe(3210n);
    for (const call of chain.calls.filter(({ method }) => method === 'eth_getLogs')) {
      const { fromBlock, toBlock } = call.params[0] as { fromBlock: string; toBlock: string };
      expect(BigInt(toBlock) - BigInt(fromBlock)).toBeLessThan(BLOCKS_PER_RANGE);
    }
  });

  it('stops when its time is up, and the next run continues from there', async () => {
    const chain = fakeChain({ finalized: upTo(9000n), logs: [] });
    const { store, state } = fakeStore(1000n);
    let ranges = 2;
    const result = await run(store, providers(chain, chain), () => --ranges > 0);
    expect(state.cursor).toBe(1000n + 2n * BLOCKS_PER_RANGE);
    expect(result.behind).toBe(String(8000n - 2n * BLOCKS_PER_RANGE));
    expect((await run(store, providers(chain, chain))).from).toBe(
      String(1001n + 2n * BLOCKS_PER_RANGE),
    );
    expect(state.cursor).toBe(9000n);
  });

  it('stops when another run moved the cursor, without skipping or crediting twice', async () => {
    const logs = [1100n, 1700n, 2300n].map((block, tx) =>
      transfer({ to: ours, units: usdt(5n), block, tx: tx + 1, index: 0 }),
    );
    const chain = fakeChain({ finalized: upTo(2500n), logs });
    const { store, state } = fakeStore(1000n);
    const results = await Promise.all([
      run(store, providers(chain, chain)),
      run(store, providers(chain, chain)),
    ]);
    expect(state.cursor).toBe(2500n);
    expect(state.recorded).toHaveLength(3);
    expect(results.some((result) => result.to !== '2500')).toBe(true);

    // The other run is ahead by the time this one finishes its first range.
    const late = fakeStore(1000n);
    const asked = chain.calls.length;
    const beaten = await run(
      { ...late.store, advance: async () => false },
      providers(chain, chain),
    );
    expect(beaten).toMatchObject({ to: null, advanced: false });
    const ranges = chain.calls.slice(asked).filter(({ method }) => method === 'eth_getLogs');
    expect(ranges).toHaveLength(2);
  });

  it('keeps the finished ranges when a provider starts to refuse logs', async () => {
    const chain = fakeChain({ finalized: upTo(9000n), logs: [] });
    let answers = 2;
    const limited: Fetch = async (url, init) =>
      String(init?.body).includes('eth_getLogs') && answers-- <= 0
        ? Response.json({ error: { code: -32005, message: 'limit exceeded' } })
        : chain.fetch(url, init);
    const { store, state } = fakeStore(1000n);
    const fetcher: Fetch = (url, init) =>
      url === 'https://secondary.test' ? limited(url, init) : chain.fetch(url, init);
    await expect(run(store, fetcher)).rejects.toThrow(
      'secondary provider: eth_getLogs: HTTP 200 -32005 limit exceeded',
    );
    expect(state.cursor).toBe(1000n + 2n * BLOCKS_PER_RANGE);
  });

  it('passes zero and dust transfers, and credits the smallest amount the ledger holds', async () => {
    const logs = [0n, 1n, 10n ** 12n - 1n, 10n ** 12n].map((units, index) =>
      transfer({ to: ours, units, block: 1001n, tx: 1, index }),
    );
    const chain = fakeChain({ finalized: upTo(1050n), logs });
    const { store, state } = fakeStore(1000n);
    expect(await run(store, providers(chain, chain))).toMatchObject({ disputed: [], recorded: 1 });
    expect(state.recorded.map((deposit) => deposit.amount)).toEqual(['0.000001']);
    expect(state.cursor).toBe(1050n);
  });

  it('gets through a flood of tiny transfers over several runs, never past an unsaved one', async () => {
    const logs = Array.from({ length: 40 }, (_, index) =>
      transfer({ to: ours, units: 10n ** 12n, block: 1001n, tx: 1, index }),
    );
    const chain = fakeChain({ finalized: upTo(1050n), logs });
    const { store, state } = fakeStore(1000n);
    const first = await run(store, providers(chain, chain), () => false);
    expect(first.advanced).toBe(false);
    expect(state.recorded.length).toBeGreaterThan(0);
    expect(state.recorded.length).toBeLessThan(40);
    expect(state.cursor).toBe(1000n);
    await run(store, providers(chain, chain));
    expect(state.recorded).toHaveLength(40);
    expect(state.cursor).toBe(1050n);
  });

  it('refuses a start block far past the chain, and waits for one just ahead', async () => {
    const chain = fakeChain({ finalized: upTo(1000n), logs: [] });
    const typo = fakeStore(1_412_000_000n);
    await expect(run(typo.store, providers(chain, chain))).rejects.toThrow('check the start block');
    const soon = fakeStore(1005n);
    expect(await run(soon.store, providers(chain, chain))).toMatchObject({ advanced: false });
    expect(soon.state.cursor).toBe(1005n);
  });

  it('records nothing twice when a range is read again', async () => {
    const logs = [transfer({ to: ours, units: usdt(50n), block: 1001n, tx: 1, index: 0 })];
    const chain = fakeChain({ finalized: upTo(1050n), logs });
    const { store, state } = fakeStore(1000n);
    await run(store, providers(chain, chain));
    state.cursor = 1000n;
    await run(store, providers(chain, chain));
    expect(state.recorded).toHaveLength(1);
  });

  it('stops without moving when a provider is down', async () => {
    const { store, state } = fakeStore(1000n);
    await expect(
      run(
        store,
        providers(
          fakeChain({ finalized: upTo(1050n), logs: [] }),
          fakeChain({ finalized: upTo(1050n), logs: [], failing: true }),
        ),
      ),
    ).rejects.toThrow();
    expect(state.cursor).toBe(1000n);
  });

  it('needs two different providers', async () => {
    const chain = fakeChain({ finalized: upTo(1050n), logs: [] });
    const { store } = fakeStore(1000n);
    await expect(
      runWatcher({
        store,
        primaryRpc: 'https://same.test',
        secondaryRpc: 'https://same.test',
        fetcher: chain.fetch,
      }),
    ).rejects.toThrow('Two different RPC providers are required');
    await expect(
      runWatcher({ store, primaryRpc: '', secondaryRpc: 'https://x.test', fetcher: chain.fetch }),
    ).rejects.toThrow();
  });

  it('moves on without asking for logs when the pool is empty', async () => {
    const chain = fakeChain({ finalized: upTo(1050n), logs: [] });
    const { store, state } = fakeStore(1000n, []);
    await run(store, providers(chain, chain));
    expect(chain.calls.some((call) => call.method === 'eth_getLogs')).toBe(false);
    expect(state.cursor).toBe(1050n);
  });
});
