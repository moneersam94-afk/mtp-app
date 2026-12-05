/**
 * The owner's wallet tool, the part that decides (task 1.3). It runs only on the owner's
 * own computer, with the seed typed in at the prompt; nothing here is ever deployed.
 *
 * Its rules, each checked by a test:
 *   - only the official USDT contract, checked on two providers before anything is signed
 *     (chain id, address, symbol, decimals and the hash of its code);
 *   - only transfer() is ever called: never approve, permit or transferFrom, and no other
 *     token is ever touched, whatever was sent to the addresses;
 *   - the destination is the vault fixed in the configuration file, never typed or copied;
 *   - every pool address must come from this seed at its index, or nothing is done.
 */
import { createHash } from 'node:crypto';

import { keccak256 } from 'viem';
import { mnemonicToAccount, type HDAccount } from 'viem/accounts';

import { USDT_BEP20 } from '../../supabase/functions/_shared/chain.ts';

export { USDT_BEP20 };

/** BNB Smart Chain. */
export const CHAIN_ID = 56;

/** The only contract functions the tool knows. A test keeps it this way. */
export const USDT_ABI = [
  {
    type: 'function',
    name: 'balanceOf',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'transfer',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'recipient', type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'symbol',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'string' }],
  },
  {
    type: 'function',
    name: 'decimals',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint8' }],
  },
] as const;

/** What the tool reads from one provider. The real one uses viem; the tests use fakes. */
export type ChainReader = {
  name: string;
  chainId(): Promise<number>;
  code(address: string): Promise<string>;
  symbol(): Promise<string>;
  decimals(): Promise<number>;
  usdtBalance(address: string): Promise<bigint>;
};

export type PoolEntry = { index: number; address: string };

export type WalletConfig = { vault: string; rpcs: [string, string]; minSweepUnits: bigint };

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** Deposit addresses: m/44'/60'/0'/0/index, the usual path, so any wallet app finds them. */
export function depositAccount(mnemonic: string, index: number): HDAccount {
  return mnemonicToAccount(mnemonic, { accountIndex: 0, addressIndex: index });
}

/** The account that pays network gas, in BNB: m/44'/60'/1'/0/0, apart from every deposit. */
export function gasAccount(mnemonic: string): HDAccount {
  return mnemonicToAccount(mnemonic, { accountIndex: 1, addressIndex: 0 });
}

export function deriveAddresses(mnemonic: string, from: number, count: number): PoolEntry[] {
  if (
    !Number.isInteger(from) ||
    from < 0 ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > 10_000
  ) {
    throw new Error('Give a starting index of 0 or more and a count from 1 to 10000');
  }
  return Array.from({ length: count }, (_, i) => ({
    index: from + i,
    address: depositAccount(mnemonic, from + i).address.toLowerCase(),
  }));
}

/** Every pool address must be this seed's address at its index. */
export function checkPool(mnemonic: string, pool: PoolEntry[]): void {
  const wrong = pool.filter(
    (entry) =>
      depositAccount(mnemonic, entry.index).address.toLowerCase() !== entry.address.toLowerCase(),
  );
  if (wrong.length > 0) {
    throw new Error(
      `These addresses do not come from this seed: ${wrong.map((entry) => entry.index).join(', ')}. Nothing was done.`,
    );
  }
}

export function readConfig(raw: unknown): WalletConfig {
  const config = raw as { vault?: unknown; rpcs?: unknown; minSweep?: unknown };
  const vault = String(config?.vault ?? '');
  if (!ADDRESS.test(vault)) throw new Error('vault must be a full 0x address');
  if (vault.toLowerCase() === USDT_BEP20.address)
    throw new Error('vault cannot be the USDT contract');
  const rpcs = Array.isArray(config.rpcs) ? config.rpcs.map(String) : [];
  if (
    rpcs.length !== 2 ||
    rpcs[0] === rpcs[1] ||
    !rpcs.every((url) => url.startsWith('https://'))
  ) {
    throw new Error('rpcs must be two different https URLs');
  }
  const min = String(config.minSweep ?? '');
  const match = /^(0|[1-9][0-9]{0,9})(?:\.([0-9]{1,6}))?$/.exec(min);
  if (!match) throw new Error('minSweep must be a USDT amount, like "5"');
  const minSweepUnits =
    BigInt(match[1] as string) * 10n ** 18n + BigInt((match[2] ?? '').padEnd(6, '0')) * 10n ** 12n;
  return {
    vault: vault.toLowerCase(),
    rpcs: [rpcs[0] as string, rpcs[1] as string],
    minSweepUnits,
  };
}

/** Stops unless every provider describes the official contract exactly. */
export async function checkContract(
  readers: ChainReader[],
  expectedCodeHash: string = USDT_BEP20.codeHash,
): Promise<void> {
  for (const reader of readers) {
    const problems: string[] = [];
    if ((await reader.chainId()) !== CHAIN_ID) problems.push('not BNB Smart Chain');
    const code = await reader.code(USDT_BEP20.address);
    if (code === '0x' || keccak256(code as `0x${string}`) !== expectedCodeHash) {
      problems.push('the contract code is not the official USDT');
    }
    if ((await reader.symbol()) !== USDT_BEP20.symbol) problems.push('the symbol is not USDT');
    if ((await reader.decimals()) !== USDT_BEP20.decimals) problems.push('the decimals are not 18');
    if (problems.length > 0) {
      throw new Error(`${reader.name}: ${problems.join('; ')}. Nothing was signed.`);
    }
  }
}

export type SweepItem = PoolEntry & { units: bigint };

/**
 * What to sweep: real USDT balances of at least the minimum, the same on both providers.
 * An address the providers disagree on is left alone and reported.
 */
export async function planSweep(
  readers: [ChainReader, ChainReader],
  pool: PoolEntry[],
  minUnits: bigint,
): Promise<{ items: SweepItem[]; disputed: PoolEntry[] }> {
  const items: SweepItem[] = [];
  const disputed: PoolEntry[] = [];
  for (const entry of pool) {
    const [first, second] = await Promise.all(
      readers.map((reader) => reader.usdtBalance(entry.address)),
    );
    if (first !== second) disputed.push(entry);
    else if ((first as bigint) >= minUnits && (first as bigint) > 0n)
      items.push({ ...entry, units: first as bigint });
  }
  return { items, disputed };
}

/** 18-decimal units as USDT, all decimals kept: for showing, never for sums. */
export function formatUsdt(units: bigint): string {
  const whole = units / 10n ** 18n;
  const fraction = (units % 10n ** 18n).toString().padStart(18, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

// Sending withdrawals (task 1.8b) ---------------------------------------------------------

/**
 * The payout account that sends withdrawals: m/44'/60'/2'/0/0, apart from every deposit
 * address and from the gas account. The owner tops it up from the vault in limited amounts.
 */
export function payoutAccount(mnemonic: string): HDAccount {
  return mnemonicToAccount(mnemonic, { accountIndex: 2, addressIndex: 0 });
}

export type BatchRow = { withdrawal: number; to: string; amount: string; units: bigint };

export type Batch = {
  id: number;
  /** sha256 of the file exactly as downloaded, the same value the admin panel shows. */
  fingerprint: string;
  rows: BatchRow[];
  totalUnits: bigint;
};

const HEADER = 'batch,withdrawal,to,amount_usdt';
const AMOUNT = /^(0|[1-9][0-9]{0,13})(?:\.([0-9]{1,6}))?$/;
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

/** A USDT amount with at most six decimals, as 18-decimal units. */
export function usdtUnits(amount: string): bigint {
  const match = AMOUNT.exec(amount);
  if (!match) throw new Error(`Not a USDT amount: ${amount}`);
  return (
    BigInt(match[1] as string) * 10n ** 18n + BigInt((match[2] ?? '').padEnd(6, '0')) * 10n ** 12n
  );
}

/** The fingerprint as the panel shows it: its first 16 characters in groups of four. */
export function shortFingerprint(fingerprint: string): string {
  return (fingerprint.slice(0, 16).match(/.{4}/g) ?? []).join(' ');
}

/**
 * Reads a batch file from the admin panel. Anything unexpected stops everything: a changed
 * header, a line from another batch, a withdrawal twice, an amount with more than six
 * decimals, a destination that is not a plain address.
 */
export function parseBatch(text: string): Batch {
  const fingerprint = createHash('sha256').update(text, 'utf8').digest('hex');
  if (!text.endsWith('\n')) throw new Error('The batch file is cut short');
  const [header, ...lines] = text.slice(0, -1).split('\n');
  if (header !== HEADER) throw new Error('This is not a batch file from the admin panel');
  if (lines.length === 0) throw new Error('The batch file has no withdrawals');
  let id: number | null = null;
  const seen = new Set<number>();
  const rows = lines.map((line, i) => {
    const parts = line.split(',');
    const [batch, withdrawal, to, amount] = parts;
    const where = `line ${i + 2}`;
    if (
      parts.length !== 4 ||
      !/^[1-9][0-9]{0,17}$/.test(batch ?? '') ||
      !/^[1-9][0-9]{0,17}$/.test(withdrawal ?? '')
    ) {
      throw new Error(`${where}: not a batch line`);
    }
    if (id === null) id = Number(batch);
    if (Number(batch) !== id) throw new Error(`${where}: from another batch`);
    if (seen.has(Number(withdrawal))) throw new Error(`${where}: withdrawal ${withdrawal} twice`);
    seen.add(Number(withdrawal));
    if (!/^0x[0-9a-f]{40}$/.test(to ?? '') || to === ZERO_ADDRESS || to === USDT_BEP20.address) {
      throw new Error(`${where}: not a wallet address`);
    }
    const units = usdtUnits(amount ?? '');
    if (units <= 0n) throw new Error(`${where}: nothing to send`);
    return { withdrawal: Number(withdrawal), to: to as string, amount: amount as string, units };
  });
  return {
    id: id as unknown as number,
    fingerprint,
    rows,
    totalUnits: rows.reduce((sum, row) => sum + row.units, 0n),
  };
}

/** What the tool remembers of each withdrawal it signed, so it never pays one twice. */
export type JournalEntry = {
  batch: number;
  to: string;
  units: string;
  nonce: number;
  hash: string;
  /** The signed transaction, so it can be broadcast again as it is: same nonce, no new payment. */
  raw: string;
};
export type Journal = Record<string, JournalEntry>;

/**
 * What to do with a withdrawal the journal already signed, given what the chain says:
 *   skip         it was paid: keep its TxID, send nothing;
 *   resend       its transaction failed on chain, so nothing was paid: sign a new one;
 *   rebroadcast  not seen and its nonce is still free: broadcast the same signed bytes;
 *   stop         not seen but its nonce was used by something else: the owner must look.
 */
export type JournalDecision = 'skip' | 'resend' | 'rebroadcast' | 'stop';

export function decideSigned(
  receipt: 'success' | 'reverted' | 'missing',
  nonceUsed: boolean,
): JournalDecision {
  if (receipt === 'success') return 'skip';
  if (receipt === 'reverted') return 'resend';
  return nonceUsed ? 'stop' : 'rebroadcast';
}

/** The file to import in the admin panel: each withdrawal and its TxID. */
export function resultsCsv(lines: { withdrawal: number; hash: string }[]): string {
  return `withdrawal,tx_hash\n${lines.map((line) => `${line.withdrawal},${line.hash}`).join('\n')}\n`;
}
