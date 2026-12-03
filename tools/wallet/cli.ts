/**
 * The owner's wallet tool (task 1.3). Run on the owner's own computer only:
 *
 *   pnpm wallet new-seed                       a new 24-word seed, shown once
 *   pnpm wallet addresses --from 0 --count 100 addresses to import into the pool
 *   pnpm wallet gas-address                    the address to fund with BNB for gas
 *   pnpm wallet sweep --pool pool.json         what would be swept (nothing is sent)
 *   pnpm wallet sweep --pool pool.json --execute
 *
 * The seed is typed at a hidden prompt, used in memory, and never written anywhere. The
 * settings are in tools/wallet/wallet.config.json (not in the repository), see
 * docs/WALLET_SETUP.md. The rules are in core.ts.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

import { createPublicClient, createWalletClient, http, type PublicClient } from 'viem';
import { english, generateMnemonic } from 'viem/accounts';
import { bsc } from 'viem/chains';
import { validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';

import {
  checkContract,
  checkPool,
  deriveAddresses,
  depositAccount,
  formatUsdt,
  gasAccount,
  planSweep,
  readConfig,
  USDT_ABI,
  USDT_BEP20,
  type ChainReader,
  type PoolEntry,
  type WalletConfig,
} from './core.ts';

const CONFIG_FILE = 'tools/wallet/wallet.config.json';
const say = (line = '') => process.stdout.write(`${line}\n`);

function option(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : undefined;
}

/** Asks for the seed without showing it on screen. */
async function askSeed(): Promise<string> {
  const prompt = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const write = (prompt as unknown as { _writeToOutput: (text: string) => void })._writeToOutput;
  let asking = true;
  (prompt as unknown as { _writeToOutput: (text: string) => void })._writeToOutput = (text) => {
    if (!asking) write.call(prompt, text);
  };
  process.stdout.write('Seed (24 words, not shown): ');
  const seed = await new Promise<string>((resolve) => prompt.question('', resolve));
  asking = false;
  prompt.close();
  say();
  const words = seed.trim().toLowerCase().split(/\s+/).join(' ');
  if (!validateMnemonic(words, wordlist))
    throw new Error('That is not a valid seed. Nothing was done.');
  return words;
}

async function ask(question: string): Promise<string> {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise<string>((resolve) => prompt.question(question, resolve));
  prompt.close();
  return answer.trim();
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

function loadConfig(): WalletConfig {
  return readConfig(JSON.parse(readFileSync(CONFIG_FILE, 'utf8')));
}

async function sweep(execute: boolean) {
  const config = loadConfig();
  const poolFile = option('pool');
  if (!poolFile) throw new Error('Give the pool file: --pool pool.json');
  const pool = (JSON.parse(readFileSync(poolFile, 'utf8')) as PoolEntry[]).map((entry) => ({
    index: entry.index,
    address: entry.address.toLowerCase(),
  }));
  if (pool.some((entry) => entry.address === config.vault))
    throw new Error('The vault cannot be a deposit address');

  const clients: [PublicClient, PublicClient] = [
    createPublicClient({ chain: bsc, transport: http(config.rpcs[0]) }),
    createPublicClient({ chain: bsc, transport: http(config.rpcs[1]) }),
  ];
  const readers: [ChainReader, ChainReader] = [
    reader('provider 1', clients[0]),
    reader('provider 2', clients[1]),
  ];

  await checkContract(readers);
  say('The USDT contract is the official one on both providers.');

  const seed = await askSeed();
  checkPool(seed, pool);
  say(`All ${pool.length} pool addresses come from this seed.`);

  const { items, disputed } = await planSweep(readers, pool, config.minSweepUnits);
  for (const entry of disputed)
    say(`Skipped, the providers disagree: #${entry.index} ${entry.address}`);
  const total = items.reduce((sum, item) => sum + item.units, 0n);
  say(
    `To sweep: ${items.length} addresses, ${formatUsdt(total)} USDT, to the vault ${config.vault}`,
  );
  for (const item of items) say(`  #${item.index} ${item.address}  ${formatUsdt(item.units)} USDT`);
  if (!execute || items.length === 0) {
    say(execute ? 'Nothing to sweep.' : 'Nothing was sent. Add --execute to send.');
    return;
  }
  if ((await ask(`Type the total (${formatUsdt(total)}) to send: `)) !== formatUsdt(total)) {
    say('Not confirmed. Nothing was sent.');
    return;
  }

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
    say(
      `  #${item.index} sent ${formatUsdt(item.units)} USDT: ${hash} ${arrived ? '(arrived)' : '(CHECK THE VAULT)'}`,
    );
    if (!arrived) throw new Error('The vault did not grow by the amount sent. Stopped.');
  }
  say('Done.');
}

async function main() {
  const command = process.argv[2];
  if (command === 'new-seed') {
    say(
      'Write these 24 words on paper, in order, and keep them offline. Anyone with them owns every address.',
    );
    say();
    say(generateMnemonic(english, 256));
    say();
    say('This is shown once and saved nowhere.');
  } else if (command === 'addresses') {
    const from = Number(option('from') ?? '0');
    const count = Number(option('count') ?? '100');
    const seed = await askSeed();
    const pool = deriveAddresses(seed, from, count);
    const out = option('out') ?? `pool-${from}-${from + count - 1}.json`;
    writeFileSync(out, `${JSON.stringify(pool, null, 2)}\n`);
    say(
      `Wrote ${pool.length} addresses to ${out}. Import them with the SQL in docs/WALLET_SETUP.md.`,
    );
  } else if (command === 'gas-address') {
    say(gasAccount(await askSeed()).address);
  } else if (command === 'sweep') {
    await sweep(process.argv.includes('--execute'));
  } else {
    say('Commands: new-seed, addresses, gas-address, sweep. See the top of tools/wallet/cli.ts.');
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
