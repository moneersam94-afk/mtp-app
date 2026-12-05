/**
 * Checking the TxIDs of withdrawals (task 1.8b), in the same run as the chain watcher.
 * Plain TypeScript with fetch and BigInt only, like chain.ts, so it runs in the Edge
 * Function and in the tests.
 *
 * A TxID pays its withdrawal only when both providers report the same:
 *   - the transaction is in a finalized block and succeeded;
 *   - it holds exactly one Transfer event, emitted by the official USDT contract;
 *   - from one of the platform's registered sending addresses;
 *   - to the withdrawal's address;
 *   - of exactly the net amount, to the last unit.
 * The database checks the last three again before it books anything.
 */
import {
  finalizedBlock,
  rpc,
  TRANSFER_TOPIC,
  unitsToUsdt,
  USDT_BEP20,
  type Fetch,
  type RpcLog,
} from './chain.ts';

export type WithdrawalToCheck = { id: number; tx_hash: string; address: string; net: string };

export type RpcReceipt = { status: string; blockNumber: string; logs: RpcLog[] } | null;

export type CheckOutcome = {
  outcome: 'sent' | 'failed' | 'mismatch' | 'pending';
  block: string | null;
  from: string | null;
  to: string | null;
  amount: string | null;
  detail: string | null;
};

export type WithdrawalStore = {
  checks(): Promise<WithdrawalToCheck[]>;
  senders(): Promise<string[]>;
  report(check: WithdrawalToCheck, outcome: CheckOutcome): Promise<string>;
};

const ADDRESS_TOPIC = /^0x0{24}([0-9a-f]{40})$/;
const NET = /^(0|[1-9][0-9]*)(?:\.([0-9]{1,6}))?$/;
const pending: CheckOutcome = {
  outcome: 'pending',
  block: null,
  from: null,
  to: null,
  amount: null,
  detail: null,
};

/** The net amount as 18-decimal units, exactly. */
export function netUnits(net: string): bigint {
  const match = NET.exec(net);
  if (!match) throw new Error(`Not an amount: ${net}`);
  return (
    BigInt(match[1] as string) * 10n ** 18n + BigInt((match[2] ?? '').padEnd(6, '0')) * 10n ** 12n
  );
}

/** What one provider's receipt says about one withdrawal. */
export function judgeReceipt(
  receipt: RpcReceipt,
  finalized: bigint,
  check: WithdrawalToCheck,
  senders: ReadonlySet<string>,
): CheckOutcome {
  if (!receipt) return pending;
  const block = BigInt(receipt.blockNumber);
  if (block > finalized) return pending;
  if (receipt.status !== '0x1') {
    return {
      ...pending,
      outcome: 'failed',
      block: block.toString(),
      detail: 'The transaction failed on chain',
    };
  }
  const transfers = receipt.logs.filter(
    (log) =>
      !log.removed &&
      log.address.toLowerCase() === USDT_BEP20.address &&
      log.topics[0]?.toLowerCase() === TRANSFER_TOPIC,
  );
  const mismatch = (
    detail: string,
    from: string | null = null,
    to: string | null = null,
    amount: string | null = null,
  ) => ({
    outcome: 'mismatch' as const,
    block: block.toString(),
    from,
    to,
    amount,
    detail,
  });
  if (transfers.length !== 1) {
    return mismatch(`${transfers.length} USDT transfers in the transaction, not 1`);
  }
  const log = transfers[0] as RpcLog;
  const from = ADDRESS_TOPIC.exec(log.topics[1]?.toLowerCase() ?? '')?.[1];
  const to = ADDRESS_TOPIC.exec(log.topics[2]?.toLowerCase() ?? '')?.[1];
  const data = log.data.toLowerCase();
  if (log.topics.length !== 3 || !from || !to || !/^0x[0-9a-f]{64}$/.test(data)) {
    return mismatch('The USDT transfer could not be read');
  }
  const units = BigInt(data);
  const found = { from: `0x${from}`, to: `0x${to}`, amount: unitsToUsdt(units) };
  const said = `from ${found.from} to ${found.to}, ${unitsToUsdt(units)} USDT`;
  if (!senders.has(found.from))
    return mismatch(`Not from a registered address: ${said}`, found.from, found.to, found.amount);
  if (found.to !== check.address)
    return mismatch(`To another address: ${said}`, found.from, found.to, found.amount);
  if (units !== netUnits(check.net))
    return mismatch(`Not the net amount: ${said}`, found.from, found.to, found.amount);
  return { outcome: 'sent', block: block.toString(), ...found, detail: null };
}

const same = (a: CheckOutcome, b: CheckOutcome) =>
  a.outcome === b.outcome &&
  a.block === b.block &&
  a.from === b.from &&
  a.to === b.to &&
  a.amount === b.amount;

export type WithdrawalRunResult = {
  checked: number;
  outcomes: Record<string, string>;
  disputed: number[];
};

export async function checkWithdrawals(options: {
  store: WithdrawalStore;
  primaryRpc: string;
  secondaryRpc: string;
  fetcher?: Fetch;
}): Promise<WithdrawalRunResult> {
  const { store, primaryRpc, secondaryRpc, fetcher = fetch } = options;
  if (!primaryRpc || !secondaryRpc || primaryRpc === secondaryRpc) {
    throw new Error('Two different RPC providers are required');
  }
  const checks = await store.checks();
  const result: WithdrawalRunResult = { checked: 0, outcomes: {}, disputed: [] };
  if (checks.length === 0) return result;

  const [primaryFinal, secondaryFinal] = await Promise.all([
    finalizedBlock(primaryRpc, fetcher),
    finalizedBlock(secondaryRpc, fetcher),
  ]);
  const finalized = primaryFinal < secondaryFinal ? primaryFinal : secondaryFinal;
  const senders = new Set((await store.senders()).map((address) => address.toLowerCase()));

  for (const check of checks) {
    const [first, second] = await Promise.all(
      [primaryRpc, secondaryRpc].map((url) =>
        rpc<RpcReceipt>(url, 'eth_getTransactionReceipt', [check.tx_hash], fetcher).then(
          (receipt) => judgeReceipt(receipt, finalized, check, senders),
        ),
      ),
    );
    // Two providers that disagree decide nothing: the TxID is read again next run.
    const agreed = same(first as CheckOutcome, second as CheckOutcome)
      ? (first as CheckOutcome)
      : pending;
    if (agreed === pending && !same(first as CheckOutcome, second as CheckOutcome))
      result.disputed.push(check.id);
    result.outcomes[String(check.id)] = await store.report(check, agreed);
    result.checked += 1;
  }
  return result;
}
