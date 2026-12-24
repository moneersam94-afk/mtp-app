/**
 * Reading USDT deposits from BNB Smart Chain (task 1.3). Plain TypeScript with fetch and
 * BigInt only, so the same file runs in the Supabase Edge Function (Deno) and in the tests
 * (Node).
 *
 * What counts as a deposit, and nothing else:
 *   - a Transfer event emitted by the official USDT contract (any other contract, however
 *     it names its token, is ignored);
 *   - in a finalized block, so it can never be undone;
 *   - to one of our addresses;
 *   - seen identically by two independent RPC providers.
 */

/** The official USDT on BNB Smart Chain, checked on two providers on 2026-12-04. */
export const USDT_BEP20 = {
  address: '0x55d398326f99059ff775485246999027b3197955',
  decimals: 18,
  symbol: 'USDT',
  /** keccak256 of the contract's code; the wallet tool refuses to sign if it differs. */
  codeHash: '0x97a48aa4c129657440dafdacd4c836389734d28cc4a0ca7403e68da660a74a59',
} as const;

/** keccak256("Transfer(address,address,uint256)"). */
export const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

/**
 * How many of our addresses go into one eth_getLogs request. Checked on 2026-12-24 with 500
 * on PublicNode, thirdweb, dRPC, NOWNodes and Sentio (docs/WALLET_SETUP.md).
 */
export const ADDRESSES_PER_REQUEST = 500;

export type RpcLog = {
  address: string;
  topics: string[];
  data: string;
  blockNumber: string;
  transactionHash: string;
  logIndex: string;
  removed?: boolean;
};

export type ChainDeposit = {
  /** The transaction hash and the event's index in it: unique for every transfer. */
  id: string;
  to: string;
  /** In USDT, at most six decimals, cut and never rounded up. */
  amount: string;
  txHash: string;
  blockNumber: bigint;
};

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const HEX = /^0x[0-9a-f]*$/;
const ADDRESS_TOPIC = /^0x0{24}([0-9a-f]{40})$/;
const UNITS_PER_MICRO_USDT = 10n ** BigInt(USDT_BEP20.decimals - 6);

/** 18-decimal units as USDT with at most six decimals, cut. "0" when below one millionth. */
export function unitsToUsdt(units: bigint): string {
  if (units < 0n) throw new Error('A transfer amount cannot be negative');
  const micro = units / UNITS_PER_MICRO_USDT;
  const whole = micro / 1_000_000n;
  const fraction = (micro % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

export function addressTopic(address: string): string {
  return `0x${'0'.repeat(24)}${address.toLowerCase().slice(2)}`;
}

/** A deposit, or null for anything that is not a real USDT transfer to one of ours. */
export function parseTransfer(log: RpcLog, ours: ReadonlySet<string>): ChainDeposit | null {
  if (log.removed) return null;
  if (log.address.toLowerCase() !== USDT_BEP20.address) return null;
  const topics = log.topics.map((topic) => topic.toLowerCase());
  if (topics.length !== 3 || topics[0] !== TRANSFER_TOPIC) return null;
  const to = ADDRESS_TOPIC.exec(topics[2] ?? '')?.[1];
  if (!to || !ours.has(`0x${to}`)) return null;
  const data = log.data.toLowerCase();
  if (!HEX.test(data) || data.length !== 66) return null;
  const amount = unitsToUsdt(BigInt(data));
  if (amount === '0') return null;
  const txHash = log.transactionHash.toLowerCase();
  return {
    id: `${txHash}:${BigInt(log.logIndex).toString()}`,
    to: `0x${to}`,
    amount,
    txHash,
    blockNumber: BigInt(log.blockNumber),
  };
}

/**
 * Keeps only deposits both providers report identically. Anything one of them reports
 * differently or alone is disputed and credited by neither.
 */
export function agree(
  first: ChainDeposit[],
  second: ChainDeposit[],
): { agreed: ChainDeposit[]; disputed: string[] } {
  const key = (deposit: ChainDeposit) =>
    `${deposit.id}|${deposit.to}|${deposit.amount}|${deposit.blockNumber}`;
  const secondKeys = new Set(second.map(key));
  const firstKeys = new Set(first.map(key));
  const agreed = first.filter((deposit) => secondKeys.has(key(deposit)));
  const disputed = [
    ...first.filter((deposit) => !secondKeys.has(key(deposit))),
    ...second.filter((deposit) => !firstKeys.has(key(deposit))),
  ].map((deposit) => deposit.id);
  return { agreed, disputed: [...new Set(disputed)] };
}

export class RpcError extends Error {
  override readonly name = 'RpcError';
}

export async function rpc<T>(
  url: string,
  method: string,
  params: unknown[],
  fetcher: Fetch = fetch,
): Promise<T> {
  let status: number;
  let text: string;
  try {
    const response = await fetcher(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(10_000),
    });
    status = response.status;
    text = await response.text();
  } catch (error) {
    // Only the kind of error: its message holds the URL, and the URL holds the owner's key.
    throw new RpcError(`${method}: no answer (${error instanceof Error ? error.name : 'error'})`);
  }
  type Answer = { result?: T; error?: { code?: number; message?: string } } | null;
  let body = null as Answer;
  try {
    body = JSON.parse(text) as Answer;
  } catch {
    // Not JSON, such as a proxy's error page: the status below says enough.
  }
  if (status < 200 || status > 299 || !body || body.error || body.result === undefined) {
    const said = [body?.error?.code, body?.error?.message].filter((part) => part !== undefined);
    throw new RpcError(
      withoutUrl(`${method}: HTTP ${status} ${said.join(' ') || 'no result'}`, url).slice(0, 300),
    );
  }
  return body.result;
}

/** A provider may repeat the URL or the key in it; neither may reach a log. */
function withoutUrl(message: string, url: string): string {
  const parts = url.split(/[/?&=#:@]+/).filter((part) => part.length >= 8);
  return [url, ...parts].reduce((clean, part) => clean.replaceAll(part, '***'), message);
}

/** Says which provider failed, by its place and never by its URL. */
export async function askProvider<T>(
  provider: 'primary' | 'secondary',
  answer: Promise<T>,
): Promise<T> {
  try {
    return await answer;
  } catch (error) {
    if (error instanceof RpcError) throw new RpcError(`${provider} provider: ${error.message}`);
    throw error;
  }
}

export async function finalizedBlock(url: string, fetcher: Fetch = fetch): Promise<bigint> {
  const block = await rpc<{ number: string } | null>(
    url,
    'eth_getBlockByNumber',
    ['finalized', false],
    fetcher,
  );
  if (!block?.number) throw new RpcError('No finalized block');
  return BigInt(block.number);
}

/** Every USDT transfer to our addresses in the block range, from one provider. */
export async function depositsInRange(
  url: string,
  from: bigint,
  to: bigint,
  addresses: string[],
  fetcher: Fetch = fetch,
): Promise<ChainDeposit[]> {
  const ours = new Set(addresses.map((address) => address.toLowerCase()));
  const deposits: ChainDeposit[] = [];
  for (let i = 0; i < addresses.length; i += ADDRESSES_PER_REQUEST) {
    const chunk = addresses.slice(i, i + ADDRESSES_PER_REQUEST).map(addressTopic);
    const logs = await rpc<RpcLog[]>(
      url,
      'eth_getLogs',
      [
        {
          address: USDT_BEP20.address,
          fromBlock: `0x${from.toString(16)}`,
          toBlock: `0x${to.toString(16)}`,
          topics: [TRANSFER_TOPIC, null, chunk],
        },
      ],
      fetcher,
    );
    if (!Array.isArray(logs)) throw new RpcError('eth_getLogs: the answer is not a list');
    for (const log of logs) {
      const deposit = parseTransfer(log, ours);
      // The provider must answer what was asked: a log outside the range is not trusted.
      if (deposit && deposit.blockNumber >= from && deposit.blockNumber <= to) {
        deposits.push(deposit);
      }
    }
  }
  return deposits.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
