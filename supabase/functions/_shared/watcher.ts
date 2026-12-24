/**
 * One run of the chain watcher (task 1.3): reads finalized blocks on two providers, range by
 * range, records the deposits both agree on, and moves the cursor after each range. It stops
 * at the newest finalized block or when its time is up; the next run continues from the
 * cursor. Everything it needs from outside is passed in, so the tests can run it against a
 * fake chain and database.
 */
import {
  agree,
  askProvider,
  depositsInRange,
  finalizedBlock,
  type ChainDeposit,
  type Fetch,
} from './chain.ts';

export type WatcherStore = {
  /** The last block read, or the one before the owner's start block, or null for neither. */
  cursor(): Promise<bigint | null>;
  addresses(): Promise<string[]>;
  record(deposit: ChainDeposit): Promise<void>;
  /** Moves the cursor from `from` to `to` only if nobody else moved it. */
  advance(from: bigint, to: bigint): Promise<boolean>;
};

export type WatcherResult = {
  /** The first block of this run, and the last one it finished. */
  from: string | null;
  to: string | null;
  recorded: number;
  disputed: string[];
  advanced: boolean;
  /** Finalized blocks still to read when the run stopped. */
  behind: string;
};

/**
 * Blocks in one eth_getLogs request. BNB Smart Chain makes about 133 a minute, so one range
 * is almost four minutes of it. Free plans refuse more than 1,000.
 */
export const BLOCKS_PER_RANGE = 500n;

/**
 * Stays this far (about nine seconds) behind the finalized block: a provider's logs can come
 * from a server a few blocks behind the one that named the block, and answer "none".
 */
export const SETTLE_BLOCKS = 20n;

/** A cursor this far past the chain can only be a mistyped start block. */
const TOO_FAR_AHEAD = 10_000n;

const RECORDS_AT_ONCE = 8;

export async function runWatcher(options: {
  store: WatcherStore;
  primaryRpc: string;
  secondaryRpc: string;
  fetcher?: Fetch;
  /** False once no new range may start. */
  hasTime?: () => boolean;
}): Promise<WatcherResult> {
  const { store, primaryRpc, secondaryRpc, fetcher = fetch, hasTime = () => true } = options;
  if (!primaryRpc || !secondaryRpc || primaryRpc === secondaryRpc) {
    throw new Error('Two different RPC providers are required');
  }

  // Only what both providers call final.
  const [primaryFinal, secondaryFinal] = await Promise.all([
    askProvider('primary', finalizedBlock(primaryRpc, fetcher)),
    askProvider('secondary', finalizedBlock(secondaryRpc, fetcher)),
  ]);
  const finalized = (primaryFinal < secondaryFinal ? primaryFinal : secondaryFinal) - SETTLE_BLOCKS;

  let cursor = await store.cursor();
  if (cursor === null) {
    // No start block was set: the first run starts here, and nothing older is scanned.
    const advanced = await store.advance(finalized + 1n, finalized);
    return {
      from: null,
      to: finalized.toString(),
      recorded: 0,
      disputed: [],
      advanced,
      behind: '0',
    };
  }
  if (cursor > finalized + TOO_FAR_AHEAD) {
    throw new Error(
      `The next block to read, ${cursor + 1n}, is far past the chain (${finalized}): check the start block`,
    );
  }

  const result: WatcherResult = {
    from: (cursor + 1n).toString(),
    to: null,
    recorded: 0,
    disputed: [],
    advanced: false,
    behind: '0',
  };
  // Read after the finalized block, which stays fixed for the whole run: every address that
  // could have been given out before these blocks is in the list.
  const addresses = cursor < finalized ? await store.addresses() : [];

  while (cursor < finalized) {
    const from: bigint = cursor + 1n;
    const last: bigint = cursor + BLOCKS_PER_RANGE;
    const to: bigint = finalized < last ? finalized : last;
    const [primary, secondary] =
      addresses.length === 0
        ? [[], []]
        : await Promise.all([
            askProvider('primary', depositsInRange(primaryRpc, from, to, addresses, fetcher)),
            askProvider('secondary', depositsInRange(secondaryRpc, from, to, addresses, fetcher)),
          ]);
    const { agreed, disputed } = agree(primary, secondary);

    // Recording is idempotent, so a range read again after a failure credits nothing twice.
    // A flood of tiny transfers can outlast the run: each run then gets further into it,
    // because what is already recorded answers at once.
    let saved = 0;
    while (saved < agreed.length && (saved === 0 || hasTime())) {
      const batch = agreed.slice(saved, saved + RECORDS_AT_ONCE);
      await Promise.all(batch.map((deposit) => store.record(deposit)));
      saved += batch.length;
    }
    result.recorded += saved;

    // A dispute keeps the cursor where it is: the same range is read again next run, and an
    // admin is told (alerts come with task 1.12) if it does not clear.
    if (disputed.length > 0) {
      result.disputed = disputed;
      break;
    }
    if (saved < agreed.length) break;
    // Another run moved the cursor meanwhile: it carries on, and this one stops.
    if (!(await store.advance(from, to))) break;
    cursor = to;
    result.to = to.toString();
    result.advanced = true;
    if (!hasTime()) break;
  }
  if (cursor < finalized) result.behind = (finalized - cursor).toString();
  return result;
}
