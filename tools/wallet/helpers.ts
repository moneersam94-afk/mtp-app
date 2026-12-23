/**
 * Small rules for the wallet window (task 1.3c): its settings, the pool files, the batch files
 * it finds, and the checks it adds before money moves. Pure, apart from reading folders, and
 * each one checked by a test. The rules that sign are in core.ts and stay as they are.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';

import {
  formatUsdt,
  gasAccount,
  payoutAccount,
  readConfig,
  USDT_BEP20,
  type PoolEntry,
  type WalletConfig,
} from './core.ts';

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** The settings file of the tool: core.ts's settings plus the two public addresses it shows. */
export type AppConfig = WalletConfig & { gasAddress?: string; payoutAddress?: string };

export function readAppConfig(raw: unknown): AppConfig {
  const config: AppConfig = readConfig(raw);
  const extra = raw as { gasAddress?: unknown; payoutAddress?: unknown };
  for (const key of ['gasAddress', 'payoutAddress'] as const) {
    const value = extra?.[key];
    if (value === undefined) continue;
    if (typeof value !== 'string' || !ADDRESS.test(value))
      throw new Error(`${key} must be a full 0x address`);
    config[key] = value.toLowerCase();
  }
  return config;
}

export type SetupInput = { vault: string; rpc1: string; rpc2: string; minSweep: string };

/**
 * What the setup screen writes to wallet.config.json: no secret, only the settings and the
 * public addresses of the gas and payout accounts, derived from the seed typed there.
 */
export function buildConfigFile(input: SetupInput, seed: string) {
  const file = {
    vault: input.vault.trim(),
    rpcs: [input.rpc1.trim(), input.rpc2.trim()],
    minSweep: input.minSweep.trim(),
    gasAddress: gasAccount(seed).address.toLowerCase(),
    payoutAddress: payoutAccount(seed).address.toLowerCase(),
  };
  const checked = readAppConfig(file);
  if (checked.vault === file.gasAddress || checked.vault === file.payoutAddress)
    throw new Error('The vault cannot be an address of the platform seed');
  return file;
}

/** The seed as typed, in the one form it can have, or an error: nothing is done with a typo. */
export function readSeed(typed: string): string {
  const words = typed.trim().toLowerCase().split(/\s+/).join(' ');
  if (!validateMnemonic(words, wordlist))
    throw new Error('That is not a valid seed. Nothing was done.');
  return words;
}

/** The seed typed now must be the one the setup saved, or nothing is signed. */
export function checkSameSeed(seed: string, config: AppConfig): void {
  const gas = gasAccount(seed).address.toLowerCase();
  const payout = payoutAccount(seed).address.toLowerCase();
  if (
    (config.gasAddress && config.gasAddress !== gas) ||
    (config.payoutAddress && config.payoutAddress !== payout)
  ) {
    throw new Error('This seed is not the one saved in the setup. Nothing was signed.');
  }
}

/** The owner types the total to send; it must be the total about to be sent, to the last digit. */
export function confirmTotal(typed: string, units: bigint): void {
  const total = formatUsdt(units);
  if (typed.trim() !== total)
    throw new Error(`The total typed is not the total to send now (${total}). Nothing was sent.`);
}

/**
 * Every pool file as one list, by index. The same index with two addresses, or one address
 * at two indexes, stops everything: one of the files is not what the tool wrote.
 */
export function mergePools(files: { name: string; entries: unknown }[]): PoolEntry[] {
  const byIndex = new Map<number, string>();
  const byAddress = new Map<string, number>();
  for (const file of files) {
    if (!Array.isArray(file.entries)) throw new Error(`${file.name} is not a pool file`);
    for (const raw of file.entries as { index?: unknown; address?: unknown }[]) {
      const index = raw?.index;
      const address = typeof raw?.address === 'string' ? raw.address.toLowerCase() : '';
      if (
        typeof index !== 'number' ||
        !Number.isInteger(index) ||
        index < 0 ||
        !ADDRESS.test(address)
      )
        throw new Error(`${file.name} is not a pool file`);
      const known = byIndex.get(index);
      if (known !== undefined && known !== address)
        throw new Error(`Two pool files give different addresses for #${index}`);
      const knownIndex = byAddress.get(address);
      if (knownIndex !== undefined && knownIndex !== index)
        throw new Error(`Two pool files give ${address} different numbers`);
      byIndex.set(index, address);
      byAddress.set(address, index);
    }
  }
  return [...byIndex]
    .map(([index, address]) => ({ index, address }))
    .sort((a, b) => a.index - b.index);
}

const POOL_FILE = /^pool-\d+-\d+\.json$/;

/** Reads every pool-*.json in these folders. */
export function loadPools(dirs: string[]): { files: string[]; pool: PoolEntry[] } {
  const files: { name: string; entries: unknown }[] = [];
  for (const dir of dirs) {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names.filter((n) => POOL_FILE.test(n)).sort()) {
      files.push({ name, entries: JSON.parse(readFileSync(join(dir, name), 'utf8')) });
    }
  }
  return { files: files.map((file) => file.name), pool: mergePools(files) };
}

/** The next addresses to prepare: right after the last one in the pool. */
export function nextFrom(pool: PoolEntry[]): number {
  return pool.reduce((next, entry) => Math.max(next, entry.index + 1), 0);
}

/** The SQL to paste in Supabase (SQL Editor) to import a pool file: addresses only. */
export function poolSql(entries: PoolEntry[]): string {
  const first = entries[0]?.index ?? 0;
  const last = entries.at(-1)?.index ?? 0;
  for (const entry of entries) {
    if (!/^0x[0-9a-f]{40}$/.test(entry.address) || entry.address === USDT_BEP20.address)
      throw new Error('Not a pool address');
  }
  return `select private.import_deposit_addresses('${JSON.stringify(entries)}'::jsonb, 'Pool ${first}-${last} from the wallet tool');\n`;
}

/** A batch file as the browser saves it: withdrawals-batch-12.csv, or "(1)" for a second copy. */
const BATCH_FILE = /^withdrawals-batch-(\d+)(?: \(\d+\))?\.csv$/;

export type FoundBatch = { path: string; name: string; modified: number };

/** The newest batch files in these folders (Downloads first), at most ten. */
export function findBatchFiles(dirs: string[]): FoundBatch[] {
  const found: FoundBatch[] = [];
  for (const dir of dirs) {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names.filter((n) => BATCH_FILE.test(n))) {
      const path = join(dir, name);
      found.push({ path, name, modified: statSync(path).mtimeMs });
    }
  }
  return found.sort((a, b) => b.modified - a.modified).slice(0, 10);
}

/** Whether a path is one of the batch files the tool found: the window may open no other file. */
export function isFoundBatch(path: string, dirs: string[]): boolean {
  return findBatchFiles(dirs).some((found) => found.path === path);
}

/** BNB for showing: six decimals, rounded down. */
export function formatBnb(wei: bigint): string {
  const micro = wei / 10n ** 12n;
  const whole = micro / 1_000_000n;
  const fraction = (micro % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}
