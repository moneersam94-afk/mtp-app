/**
 * One run of the chain watcher (task 1.3): reads the next range of finalized blocks on two
 * providers, records the deposits both agree on, and moves the cursor. Everything it needs
 * from outside is passed in, so the tests can run it against a fake chain and database.
 */
import { agree, depositsInRange, finalizedBlock, type ChainDeposit, type Fetch } from './chain.ts';

export type WatcherStore = {
  cursor(): Promise<bigint | null>;
  addresses(): Promise<string[]>;
  record(deposit: ChainDeposit): Promise<void>;
  /** Moves the cursor from `from` to `to` only if nobody else moved it. */
  advance(from: bigint, to: bigint): Promise<boolean>;
};

export type WatcherResult = {
  from: string | null;
  to: string | null;
  recorded: number;
  disputed: string[];
  advanced: boolean;
};

/** At most this many blocks per run (about five minutes of BNB Smart Chain). */
export const MAX_BLOCKS_PER_RUN = 100n;

export async function runWatcher(options: {
  store: WatcherStore;
  primaryRpc: string;
  secondaryRpc: string;
  fetcher?: Fetch;
}): Promise<WatcherResult> {
  const { store, primaryRpc, secondaryRpc, fetcher = fetch } = options;
  if (!primaryRpc || !secondaryRpc || primaryRpc === secondaryRpc) {
    throw new Error('Two different RPC providers are required');
  }

  // Only what both providers call final.
  const [primaryFinal, secondaryFinal] = await Promise.all([
    finalizedBlock(primaryRpc, fetcher),
    finalizedBlock(secondaryRpc, fetcher),
  ]);
  const finalized = primaryFinal < secondaryFinal ? primaryFinal : secondaryFinal;

  const cursor = await store.cursor();
  if (cursor === null) {
    // The first run starts here; nothing older is scanned.
    const advanced = await store.advance(finalized + 1n, finalized);
    return { from: null, to: finalized.toString(), recorded: 0, disputed: [], advanced };
  }

  const from = cursor + 1n;
  const last = from + MAX_BLOCKS_PER_RUN - 1n;
  const to = finalized < last ? finalized : last;
  if (to < from) {
    return { from: from.toString(), to: null, recorded: 0, disputed: [], advanced: false };
  }

  const addresses = await store.addresses();
  const [primary, secondary] =
    addresses.length === 0
      ? [[], []]
      : await Promise.all([
          depositsInRange(primaryRpc, from, to, addresses, fetcher),
          depositsInRange(secondaryRpc, from, to, addresses, fetcher),
        ]);
  const { agreed, disputed } = agree(primary, secondary);

  // Recording is idempotent, so a range read again after a failure credits nothing twice.
  for (const deposit of agreed) await store.record(deposit);

  // A dispute keeps the cursor where it is: the same range is read again next run, and an
  // admin is told (alerts come with task 1.12) if it does not clear.
  if (disputed.length > 0) {
    return {
      from: from.toString(),
      to: to.toString(),
      recorded: agreed.length,
      disputed,
      advanced: false,
    };
  }
  const advanced = await store.advance(from, to);
  return { from: from.toString(), to: to.toString(), recorded: agreed.length, disputed, advanced };
}
