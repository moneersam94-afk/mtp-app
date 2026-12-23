/**
 * The owner's wallet tool on the command line (task 1.3). The wallet window (wallet.cmd,
 * app.ts) does the same with buttons; these commands stay as a fallback. Run on the owner's
 * own computer only:
 *
 *   pnpm wallet new-seed                       a new 24-word seed, shown once
 *   pnpm wallet addresses --from 0 --count 100 addresses to import into the pool
 *   pnpm wallet gas-address                    the address to fund with BNB for gas
 *   pnpm wallet sweep --pool pool.json         what would be swept (nothing is sent)
 *   pnpm wallet sweep --pool pool.json --execute
 *   pnpm wallet payout-address                 the address that sends withdrawals (task 1.8b)
 *   pnpm wallet send --batch batch-12.csv      what would be sent (nothing is sent)
 *   pnpm wallet send --batch batch-12.csv --execute
 *
 * The seed is typed at a hidden prompt, used in memory, and never written anywhere. The
 * settings are in tools/wallet/wallet.config.json (not in the repository), see
 * docs/WALLET_SETUP.md. The rules are in core.ts; the steps that sign in actions.ts.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

import { english, generateMnemonic } from 'viem/accounts';

import {
  loadConfig,
  sendPreview,
  sendRun,
  sweepPreview,
  sweepRun,
  type WalletEvent,
} from './actions.ts';
import {
  deriveAddresses,
  gasAccount,
  parseBatch,
  payoutAccount,
  shortFingerprint,
  type PoolEntry,
} from './core.ts';
import { readSeed } from './helpers.ts';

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
  return readSeed(seed);
}

async function ask(question: string): Promise<string> {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise<string>((resolve) => prompt.question(question, resolve));
  prompt.close();
  return answer.trim();
}

function show(event: WalletEvent) {
  if (event.kind === 'contractOk') say('The USDT contract is the official one on both providers.');
  else if (event.kind === 'poolOk') say(`All ${event.count} pool addresses come from this seed.`);
  else if (event.kind === 'swept')
    say(`  #${event.index} sent ${event.amount} USDT: ${event.hash}`);
  else if (event.kind === 'alreadyPaid') say(`  ${event.withdrawal}: already paid, ${event.hash}`);
  else if (event.kind === 'sent')
    say(`  ${event.withdrawal} sent ${event.amount} USDT: ${event.hash}`);
  else say(`Wrote ${event.path}: import it in the admin panel (Withdrawals, TxIDs).`);
}

async function sweep(execute: boolean) {
  const config = loadConfig();
  const poolFile = option('pool');
  if (!poolFile) throw new Error('Give the pool file: --pool pool.json');
  const pool = (JSON.parse(readFileSync(poolFile, 'utf8')) as PoolEntry[]).map((entry) => ({
    index: entry.index,
    address: entry.address.toLowerCase(),
  }));

  const preview = await sweepPreview(config, pool);
  say('The USDT contract is the official one on both providers.');
  for (const entry of preview.disputed)
    say(`Skipped, the providers disagree: #${entry.index} ${entry.address}`);
  say(
    `To sweep: ${preview.items.length} addresses, ${preview.total} USDT, to the vault ${config.vault}`,
  );
  for (const item of preview.items) say(`  #${item.index} ${item.address}  ${item.amount} USDT`);
  if (!execute || preview.items.length === 0) {
    say(execute ? 'Nothing to sweep.' : 'Nothing was sent. Add --execute to send.');
    return;
  }
  const seed = await askSeed();
  const typed = await ask(`Type the total (${preview.total}) to send: `);
  await sweepRun(config, pool, seed, typed, show);
  say('Done.');
}

async function send(execute: boolean) {
  const config = loadConfig();
  const batchFile = option('batch');
  if (!batchFile) throw new Error('Give the batch file: --batch batch-12.csv');
  const text = readFileSync(batchFile, 'utf8');
  const batch = parseBatch(text);
  say(`Batch ${batch.id}: ${batch.rows.length} withdrawals.`);
  say(`Fingerprint: ${shortFingerprint(batch.fingerprint)}  (full: ${batch.fingerprint})`);
  say('Check that the admin panel shows the same fingerprint for this batch before going on.');

  const seed = await askSeed();
  const preview = await sendPreview(config, text, payoutAccount(seed).address.toLowerCase());
  say(`Sending from the payout account ${preview.payout}.`);
  for (const row of preview.rows)
    say(`  ${row.withdrawal}  ${row.to}  ${row.amount} USDT  ${row.state}`);
  say(
    `Payout balance: ${preview.balance} USDT. To sign now: ${preview.toSign}, ${preview.total} USDT.`,
  );
  if (!preview.enough)
    throw new Error(
      'The payout account does not hold enough USDT. Top it up from the vault first.',
    );
  if (!execute) {
    say('Nothing was sent. Add --execute to send.');
    return;
  }
  const typed = preview.toSign > 0 ? await ask(`Type the total (${preview.total}) to send: `) : '';
  await sendRun(config, text, seed, typed, `withdrawals-batch-${batch.id}-results.csv`, show);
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
  } else if (command === 'payout-address') {
    say(payoutAccount(await askSeed()).address.toLowerCase());
  } else if (command === 'send') {
    await send(process.argv.includes('--execute'));
  } else {
    say(
      'Commands: new-seed, addresses, gas-address, sweep, payout-address, send. See the top of tools/wallet/cli.ts.',
    );
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
