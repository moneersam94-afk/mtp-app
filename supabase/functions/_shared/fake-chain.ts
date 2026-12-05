/**
 * A pretend BNB Smart Chain RPC provider for the tests: it answers eth_getBlockByNumber
 * ("finalized") and eth_getLogs from a fixed list of logs, the way a real provider filters
 * them, and eth_getTransactionReceipt from a fixed list of receipts. Test-only; nothing in the app imports it.
 */
import { addressTopic, TRANSFER_TOPIC, USDT_BEP20, type Fetch, type RpcLog } from './chain.ts';

export function transfer(options: {
  to: string;
  units: bigint;
  block: bigint;
  tx: number;
  index: number;
  contract?: string;
  from?: string;
}): RpcLog {
  return {
    address: options.contract ?? USDT_BEP20.address,
    topics: [
      TRANSFER_TOPIC,
      addressTopic(options.from ?? `0x${'f'.repeat(40)}`),
      addressTopic(options.to),
    ],
    data: `0x${options.units.toString(16).padStart(64, '0')}`,
    blockNumber: `0x${options.block.toString(16)}`,
    transactionHash: `0x${options.tx.toString(16).padStart(64, '0')}`,
    logIndex: `0x${options.index.toString(16)}`,
  };
}

type Call = { method: string; params: unknown[] };

export function fakeChain(options: {
  finalized: bigint;
  logs: RpcLog[];
  /** A dishonest provider: returns every log, whatever range was asked for. */
  ignoreRange?: boolean;
  /** A provider that is down. */
  failing?: boolean;
  /** Transaction receipts by hash (task 1.8b); a hash not listed has none yet. */
  receipts?: Record<string, { status: string; blockNumber: bigint; logs: RpcLog[] }>;
}) {
  const calls: Call[] = [];
  const fetcher: Fetch = async (_url, init) => {
    const { method, params } = JSON.parse(String(init?.body)) as Call;
    calls.push({ method, params });
    if (options.failing) return new Response('unavailable', { status: 503 });
    let result: unknown;
    if (method === 'eth_getBlockByNumber') {
      result = { number: `0x${options.finalized.toString(16)}` };
    } else if (method === 'eth_getLogs') {
      const filter = params[0] as {
        address: string;
        fromBlock: string;
        toBlock: string;
        topics: [string, null, string[]];
      };
      const from = BigInt(filter.fromBlock);
      const to = BigInt(filter.toBlock);
      const recipients = new Set(filter.topics[2]);
      result = options.logs.filter(
        (log) =>
          log.address.toLowerCase() === filter.address &&
          log.topics[0] === filter.topics[0] &&
          recipients.has(log.topics[2] as string) &&
          (options.ignoreRange ||
            (BigInt(log.blockNumber) >= from && BigInt(log.blockNumber) <= to)),
      );
    } else if (method === 'eth_getTransactionReceipt') {
      const receipt = options.receipts?.[String(params[0])];
      result = receipt
        ? { ...receipt, blockNumber: `0x${receipt.blockNumber.toString(16)}` }
        : null;
    } else {
      return Response.json({
        jsonrpc: '2.0',
        id: 1,
        error: { message: `unknown method ${method}` },
      });
    }
    return Response.json({ jsonrpc: '2.0', id: 1, result });
  };
  return { fetch: fetcher, calls };
}
