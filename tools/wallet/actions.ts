/**
 * Sweeping deposits and sending withdrawals (tasks 1.3, 1.8b, 1.3c): the steps that talk to the
 * chain and sign, shared by the command line (cli.ts) and the wallet window (app.ts). Each one
 * is in two parts: a preview that needs no seed and sends nothing, then the run, which takes
 * the seed and the total the owner typed, checks everything again, and only then signs.
 * The rules are in core.ts; the added checks in helpers.ts.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  http,
  keccak256,
  type PublicClient,
} from 'viem';
import { bsc } from 'viem/chains';

import {
  checkContract,
  checkPool,
  decideSigned,
  depositAccount,
  formatUsdt,
  gasAccount,
  parseBatch,
  payoutAccount,
  planSweep,
  resultsCsv,
  USDT_ABI,
  USDT_BEP20,
  type BatchRow,
  type ChainReader,
  type Journal,
  type PoolEntry,
} from './core.ts';
import {
  checkSameSeed,
  confirmTotal,
  formatBnb,
  readAppConfig,
  type AppConfig,
} from './helpers.ts';

/** tools/wallet/, wherever the tool is started from. */
export const WALLET_DIR = fileURLToPath(new URL('.', import.meta.url));
export const CONFIG_FILE = `${WALLET_DIR}wallet.config.json`;
/** Every withdrawal this computer ever signed (not in the repository: tools/wallet/*.json). */
export const JOURNAL_FILE = `${WALLET_DIR}withdrawal-journal.json`;

/** What a run reports as it goes, for the screen or the terminal to show in its language. */
export type WalletEvent =
  | { kind: 'contractOk' }
  | { kind: 'poolOk'; count: number }
  | { kind: 'swept'; index: number; amount: string; hash: string }
  | { kind: 'alreadyPaid'; withdrawal: number; hash: string }
  | { kind: 'sent'; withdrawal: number; amount: string; hash: string }
  | { kind: 'results'; path: string };
export type Emit = (event: WalletEvent) => void;

export function loadConfig(): AppConfig {
  return readAppConfig(JSON.parse(readFileSync(CONFIG_FILE, 'utf8')));
}

function reader(name: string, client: PublicClient): ChainReader {
  const usdt = { address: USDT_BEP20.address, abi: USDT_ABI } as const;
  return {
    name,
    chainId: () => client.getChainId(),
    code: async (address) => (await client.getCode({ address: address as `0x${string}` })) ?? '0x',
    symbol: () => client.readContract({ ...usdt, functionName: 'symbol' }),
    decimals: () => client.readContract({ ...usdt, functionName: 'decimals' }),
    usdtBalance: (address) =>
      client.readContract({ ...usdt, functionName: 'balanceOf', args: [address as `0x${string}`] }),
  };
}

function connect(config: AppConfig) {
  const clients: [PublicClient, PublicClient] = [
    createPublicClient({ chain: bsc, transport: http(config.rpcs[0]) }),
    createPublicClient({ chain: bsc, transport: http(config.rpcs[1]) }),
  ];
  const readers: [ChainReader, ChainReader] = [
    reader('provider 1', clients[0]),
    reader('provider 2', clients[1]),
  ];
  return { clients, readers };
}

/** USDT at an address, only when both providers give the same balance. */
async function agreedUsdt(readers: ChainReader[], address: string): Promise<bigint | null> {
  const [first, second] = await Promise.all(readers.map((r) => r.usdtBalance(address)));
  return first === second ? (first as bigint) : null;
}

// Status ---------------------------------------------------------------------------------

/** The balances the owner watches. Needs no seed: the addresses are public. */
export async function status(config: AppConfig) {
  const { clients, readers } = connect(config);
  const bnb = (address?: string) =>
    address ? clients[0].getBalance({ address: address as `0x${string}` }) : null;
  const usdt = (address?: string) => (address ? agreedUsdt(readers, address) : null);
  const [vaultUsdt, payoutUsdt, payoutBnb, gasBnb] = await Promise.all([
    usdt(config.vault),
    usdt(config.payoutAddress),
    bnb(config.payoutAddress),
    bnb(config.gasAddress),
  ]);
  // null: unknown address, or the providers disagree.
  const usdtText = (units: bigint | null) => (units === null ? null : formatUsdt(units));
  const bnbText = (wei: bigint | null) => (wei === null ? null : formatBnb(wei));
  return {
    vault: config.vault,
    gasAddress: config.gasAddress ?? null,
    payoutAddress: config.payoutAddress ?? null,
    vaultUsdt: usdtText(vaultUsdt),
    payoutUsdt: usdtText(payoutUsdt),
    payoutBnb: bnbText(payoutBnb),
    gasBnb: bnbText(gasBnb),
  };
}

// Sweeping -------------------------------------------------------------------------------

function checkPoolFile(config: AppConfig, pool: PoolEntry[]) {
  if (pool.length === 0) throw new Error('There is no pool file. Prepare the addresses first.');
  if (pool.some((entry) => entry.address === config.vault))
    throw new Error('The vault cannot be a deposit address');
}

/** What would be swept, and nothing is sent. */
export async function sweepPreview(config: AppConfig, pool: PoolEntry[]) {
  checkPoolFile(config, pool);
  const { readers } = connect(config);
  await checkContract(readers);
  const { items, disputed } = await planSweep(readers, pool, config.minSweepUnits);
  const units = items.reduce((sum, item) => sum + item.units, 0n);
  return {
    vault: config.vault,
    addresses: pool.length,
    items: items.map((item) => ({ ...item, amount: formatUsdt(item.units) })),
    disputed,
    total: formatUsdt(units),
  };
}

/**
 * Sweeps every agreed balance to the vault. Everything is checked again first: the contract,
 * the seed against the pool and the setup, the balances, and the total the owner typed.
 */
export async function sweepRun(
  config: AppConfig,
  pool: PoolEntry[],
  seed: string,
  typedTotal: string,
  emit: Emit,
) {
  checkPoolFile(config, pool);
  const { clients, readers } = connect(config);
  await checkContract(readers);
  emit({ kind: 'contractOk' });
  checkSameSeed(seed, config);
  checkPool(seed, pool);
  emit({ kind: 'poolOk', count: pool.length });

  const { items } = await planSweep(readers, pool, config.minSweepUnits);
  const total = items.reduce((sum, item) => sum + item.units, 0n);
  if (items.length === 0) return { swept: 0, total: '0' };
  confirmTotal(typedTotal, total);

  const gas = gasAccount(seed);
  const gasWallet = createWalletClient({
    account: gas,
    chain: bsc,
    transport: http(config.rpcs[0]),
  });
  for (const item of items) {
    const account = depositAccount(seed, item.index);
    const wallet = createWalletClient({ account, chain: bsc, transport: http(config.rpcs[0]) });
    const call = {
      address: USDT_BEP20.address,
      abi: USDT_ABI,
      functionName: 'transfer',
      args: [config.vault as `0x${string}`, item.units],
      account,
    } as const;

    // Gas: top the address up with just enough BNB from the gas account.
    const [estimate, price, bnb] = await Promise.all([
      clients[0].estimateContractGas(call),
      clients[0].getGasPrice(),
      clients[0].getBalance({ address: account.address }),
    ]);
    const needed = (estimate * price * 12n) / 10n;
    if (bnb < needed) {
      const topUp = await gasWallet.sendTransaction({ to: account.address, value: needed - bnb });
      await clients[0].waitForTransactionReceipt({ hash: topUp });
    }

    const vaultBefore = await Promise.all(readers.map((r) => r.usdtBalance(config.vault)));
    const hash = await wallet.writeContract(call);
    const receipt = await clients[0].waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success')
      throw new Error(`#${item.index}: the transfer failed (${hash}). Stopped.`);
    const vaultAfter = await Promise.all(readers.map((r) => r.usdtBalance(config.vault)));
    const arrived = vaultAfter.every(
      (after, i) => after - (vaultBefore[i] as bigint) === item.units,
    );
    if (!arrived)
      throw new Error(
        `#${item.index} (${hash}): the vault did not grow by the amount sent. Stopped.`,
      );
    emit({ kind: 'swept', index: item.index, amount: formatUsdt(item.units), hash });
  }
  return { swept: items.length, total: formatUsdt(total) };
}

// Sending withdrawals --------------------------------------------------------------------

function readJournal(): Journal {
  return existsSync(JOURNAL_FILE)
    ? (JSON.parse(readFileSync(JOURNAL_FILE, 'utf8')) as Journal)
    : {};
}

/**
 * Where each withdrawal of the batch stands, from the journal and the chain: already paid,
 * to broadcast again as signed, or to sign now. Stops on anything the owner must look at.
 */
async function planSend(config: AppConfig, batchText: string, payout: string) {
  const batch = parseBatch(batchText);
  const { clients, readers } = connect(config);
  await checkContract(readers);
  const own = [payout, config.vault, config.gasAddress].filter(Boolean);
  for (const row of batch.rows) {
    if (own.includes(row.to)) {
      throw new Error(
        `Withdrawal ${row.withdrawal} goes to the platform's own address. Nothing was sent.`,
      );
    }
  }

  const journal = readJournal();
  const paid: { withdrawal: number; hash: string }[] = [];
  const toSign: BatchRow[] = [];
  const toRebroadcast: BatchRow[] = [];
  const resend: number[] = [];
  const sentNonces = await clients[0].getTransactionCount({
    address: payout as `0x${string}`,
    blockTag: 'latest',
  });
  for (const row of batch.rows) {
    const entry = journal[String(row.withdrawal)];
    if (!entry) {
      toSign.push(row);
      continue;
    }
    if (entry.to !== row.to || entry.units !== row.units.toString()) {
      throw new Error(
        `Withdrawal ${row.withdrawal} was signed before with other details. Nothing was sent.`,
      );
    }
    const receipt = await clients[0]
      .getTransactionReceipt({ hash: entry.hash as `0x${string}` })
      .then((found) => found.status)
      .catch(() => 'missing' as const);
    const decision = decideSigned(receipt, sentNonces > entry.nonce);
    if (decision === 'skip') paid.push({ withdrawal: row.withdrawal, hash: entry.hash });
    else if (decision === 'resend') {
      resend.push(row.withdrawal);
      toSign.push(row);
    } else if (decision === 'rebroadcast') toRebroadcast.push(row);
    else {
      throw new Error(
        `Withdrawal ${row.withdrawal}: ${entry.hash} is not on chain but its nonce ${entry.nonce} was used. ` +
          'Look it up on BscScan before anything else. Nothing was sent.',
      );
    }
  }

  const units = toSign.reduce((sum, row) => sum + row.units, 0n);
  const balance = await agreedUsdt(readers, payout);
  if (balance === null)
    throw new Error('The providers disagree on the payout balance. Nothing was sent.');
  return { batch, clients, journal, paid, toSign, toRebroadcast, resend, units, balance };
}

/** What a batch would send, and nothing is sent. */
export async function sendPreview(config: AppConfig, batchText: string, payout: string) {
  const plan = await planSend(config, batchText, payout);
  const state = (withdrawal: number) =>
    plan.paid.some((p) => p.withdrawal === withdrawal)
      ? 'paid'
      : plan.toRebroadcast.some((r) => r.withdrawal === withdrawal)
        ? 'rebroadcast'
        : plan.resend.includes(withdrawal)
          ? 'resend'
          : 'new';
  return {
    id: plan.batch.id,
    fingerprint: plan.batch.fingerprint,
    payout,
    rows: plan.batch.rows.map((row) => ({
      withdrawal: row.withdrawal,
      to: row.to,
      amount: row.amount,
      state: state(row.withdrawal),
    })),
    batchTotal: formatUsdt(plan.batch.totalUnits),
    toSign: plan.toSign.length,
    total: formatUsdt(plan.units),
    balance: formatUsdt(plan.balance),
    enough: plan.balance >= plan.units,
  };
}

/**
 * Sends a batch from the payout account: one plain USDT transfer each, one after the other.
 * Each transaction is signed and written to the journal before it is broadcast, so a crash
 * never leads to paying the same withdrawal twice. The results file is written at the end,
 * or when a transfer fails, for the admin panel to import.
 */
export async function sendRun(
  config: AppConfig,
  batchText: string,
  seed: string,
  typedTotal: string,
  resultsPath: string,
  emit: Emit,
) {
  checkSameSeed(seed, config);
  const payout = payoutAccount(seed);
  const plan = await planSend(config, batchText, payout.address.toLowerCase());
  emit({ kind: 'contractOk' });
  const { batch, clients, journal, paid, toSign, toRebroadcast, units } = plan;
  for (const entry of paid) emit({ kind: 'alreadyPaid', ...entry });
  if (plan.balance < units)
    throw new Error(
      'The payout account does not hold enough USDT. Top it up from the vault first.',
    );
  if (toSign.length > 0) confirmTotal(typedTotal, units);

  const saveJournal = () => writeFileSync(JOURNAL_FILE, `${JSON.stringify(journal, null, 2)}\n`);
  const results = () => {
    writeFileSync(resultsPath, resultsCsv(paid));
    emit({ kind: 'results', path: resultsPath });
  };
  const wait = async (row: BatchRow, hash: string) => {
    const receipt = await clients[0].waitForTransactionReceipt({ hash: hash as `0x${string}` });
    if (receipt.status !== 'success') {
      results();
      throw new Error(
        `${row.withdrawal}: the transfer failed (${hash}). Stopped; record it in the panel, then return it.`,
      );
    }
    paid.push({ withdrawal: row.withdrawal, hash });
    emit({ kind: 'sent', withdrawal: row.withdrawal, amount: row.amount, hash });
  };

  for (const row of toRebroadcast) {
    const entry = journal[String(row.withdrawal)] as Journal[string];
    await clients[0]
      .sendRawTransaction({ serializedTransaction: entry.raw as `0x${string}` })
      .catch(() => undefined);
    await wait(row, entry.hash);
  }
  for (const row of toSign) {
    const call = {
      address: USDT_BEP20.address,
      abi: USDT_ABI,
      functionName: 'transfer',
      args: [row.to as `0x${string}`, row.units],
      account: payout,
    } as const;
    const [nonce, gas, gasPrice] = await Promise.all([
      clients[0].getTransactionCount({ address: payout.address, blockTag: 'pending' }),
      clients[0].estimateContractGas(call),
      clients[0].getGasPrice(),
    ]);
    const raw = await payout.signTransaction({
      type: 'legacy',
      chainId: bsc.id,
      to: USDT_BEP20.address,
      data: encodeFunctionData({
        abi: USDT_ABI,
        functionName: 'transfer',
        args: [row.to as `0x${string}`, row.units],
      }),
      value: 0n,
      nonce,
      gas: (gas * 12n) / 10n,
      gasPrice,
    });
    const hash = keccak256(raw);
    // Written down before it leaves this computer.
    journal[String(row.withdrawal)] = {
      batch: batch.id,
      to: row.to,
      units: row.units.toString(),
      nonce,
      hash,
      raw,
    };
    saveJournal();
    await clients[0].sendRawTransaction({ serializedTransaction: raw });
    await wait(row, hash);
  }
  results();
  return { batch: batch.id, paid: paid.length, total: formatUsdt(units), resultsPath };
}
