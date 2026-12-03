import { describe, expect, it } from 'vitest';

import type { ChainDeposit, Fetch } from './chain.ts';
import { fakeChain, transfer } from './fake-chain.ts';
import { MAX_BLOCKS_PER_RUN, runWatcher, type WatcherStore } from './watcher.ts';

const ours = '0x' + 'a'.repeat(40);
const usdt = (whole: bigint) => whole * 10n ** 18n;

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

const run = (store: WatcherStore, fetcher: Fetch) =>
  runWatcher({
    store,
    primaryRpc: 'https://primary.test',
    secondaryRpc: 'https://secondary.test',
    fetcher,
  });

describe('runWatcher', () => {
  it('starts at the newest finalized block and scans nothing older', async () => {
    const chain = fakeChain({
      finalized: 1000n,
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
      providers(fakeChain({ finalized: 1050n, logs }), fakeChain({ finalized: 1050n, logs })),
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
        fakeChain({ finalized: 1050n, logs: [real, invented] }),
        fakeChain({ finalized: 1050n, logs: [real] }),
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
          finalized: 1050n,
          logs: [transfer({ to: ours, units: usdt(50n), block: 1001n, tx: 1, index: 0 })],
        }),
        fakeChain({
          finalized: 1050n,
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
    const chain = fakeChain({ finalized: 1050n, logs: [fake] });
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
        fakeChain({ finalized: 1050n, logs: [recent] }),
        fakeChain({ finalized: 1030n, logs: [recent] }),
      ),
    );
    expect(result.to).toBe('1030');
    expect(state.recorded).toEqual([]);
    expect(state.cursor).toBe(1030n);
  });

  it(`reads at most ${MAX_BLOCKS_PER_RUN} blocks per run`, async () => {
    const chain = fakeChain({ finalized: 5000n, logs: [] });
    const { store, state } = fakeStore(1000n);
    await run(store, providers(chain, chain));
    expect(state.cursor).toBe(1000n + MAX_BLOCKS_PER_RUN);
  });

  it('records nothing twice when a range is read again', async () => {
    const logs = [transfer({ to: ours, units: usdt(50n), block: 1001n, tx: 1, index: 0 })];
    const chain = fakeChain({ finalized: 1050n, logs });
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
          fakeChain({ finalized: 1050n, logs: [] }),
          fakeChain({ finalized: 1050n, logs: [], failing: true }),
        ),
      ),
    ).rejects.toThrow();
    expect(state.cursor).toBe(1000n);
  });

  it('needs two different providers', async () => {
    const chain = fakeChain({ finalized: 1050n, logs: [] });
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
    const chain = fakeChain({ finalized: 1050n, logs: [] });
    const { store, state } = fakeStore(1000n, []);
    await run(store, providers(chain, chain));
    expect(chain.calls.some((call) => call.method === 'eth_getLogs')).toBe(false);
    expect(state.cursor).toBe(1050n);
  });
});
