import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { deriveAddresses, gasAccount, payoutAccount, USDT_BEP20 } from './core.ts';
import {
  buildConfigFile,
  checkSameSeed,
  confirmTotal,
  findBatchFiles,
  formatBnb,
  isFoundBatch,
  loadPools,
  mergePools,
  nextFrom,
  poolSql,
  readAppConfig,
  readSeed,
} from './helpers.ts';

// The well-known public test seed (Hardhat, Foundry): never holds real money.
const testSeed = 'test test test test test test test test test test test junk';
const otherSeed =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

const setup = {
  vault: '0x' + 'B'.repeat(40),
  rpc1: 'https://a.test',
  rpc2: 'https://b.test',
  minSweep: '5',
};

const dirs: string[] = [];
function folder() {
  const dir = mkdtempSync(join(tmpdir(), 'wallet-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('the seed typed in the window', () => {
  it('is read in one form, whatever the spaces and capitals', () => {
    expect(readSeed(`  TEST test\n test test test test test test test test test   junk `)).toBe(
      testSeed,
    );
  });

  it('is refused with one wrong word', () => {
    expect(() => readSeed(testSeed.replace('junk', 'junks'))).toThrow('not a valid seed');
  });

  it('must be the seed saved in the setup', () => {
    const config = readAppConfig(buildConfigFile(setup, testSeed));
    expect(() => checkSameSeed(testSeed, config)).not.toThrow();
    expect(() => checkSameSeed(otherSeed, config)).toThrow('not the one saved in the setup');
  });

  it('is checked against each saved address on its own', () => {
    const file = buildConfigFile(setup, testSeed);
    const gasOnly = readAppConfig({ ...file, payoutAddress: undefined });
    const payoutOnly = readAppConfig({ ...file, gasAddress: undefined });
    expect(() => checkSameSeed(otherSeed, gasOnly)).toThrow('not the one saved');
    expect(() => checkSameSeed(otherSeed, payoutOnly)).toThrow('not the one saved');
  });
});

describe('the setup file', () => {
  it('holds the settings and the two public addresses, never the seed', () => {
    const file = buildConfigFile(setup, testSeed);
    expect(file).toEqual({
      vault: setup.vault,
      rpcs: ['https://a.test', 'https://b.test'],
      minSweep: '5',
      gasAddress: gasAccount(testSeed).address.toLowerCase(),
      payoutAddress: payoutAccount(testSeed).address.toLowerCase(),
    });
    expect(JSON.stringify(file)).not.toContain('test test');
  });

  it('is checked like any settings file', () => {
    expect(() => buildConfigFile({ ...setup, rpc2: setup.rpc1 }, testSeed)).toThrow('rpcs');
    expect(() => buildConfigFile({ ...setup, vault: USDT_BEP20.address }, testSeed)).toThrow(
      'USDT contract',
    );
  });

  it('refuses a vault on the platform seed', () => {
    const payout = payoutAccount(testSeed).address;
    expect(() => buildConfigFile({ ...setup, vault: payout }, testSeed)).toThrow('platform seed');
  });

  it('refuses a saved address that is not an address', () => {
    expect(() =>
      readAppConfig({
        vault: setup.vault,
        rpcs: ['https://a.test', 'https://b.test'],
        minSweep: '5',
        gasAddress: '0x12',
      }),
    ).toThrow('gasAddress');
  });
});

describe('the typed total', () => {
  it('must be the total about to be sent, to the last digit', () => {
    const units = 12_500_000_000_000_000_000n;
    expect(() => confirmTotal('12.5', units)).not.toThrow();
    expect(() => confirmTotal(' 12.5 ', units)).not.toThrow();
    expect(() => confirmTotal('12.50', units)).toThrow('(12.5)');
    expect(() => confirmTotal('12', units)).toThrow('Nothing was sent');
    expect(() => confirmTotal('', units)).toThrow('Nothing was sent');
  });
});

describe('pool files', () => {
  const pool = deriveAddresses(testSeed, 0, 4);

  it('are read as one list by number, a repeated line once', () => {
    expect(
      mergePools([
        { name: 'b', entries: pool.slice(2) },
        { name: 'a', entries: pool.slice(0, 3) },
      ]),
    ).toEqual(pool);
  });

  it('stop on two addresses for one number, or two numbers for one address', () => {
    const other = deriveAddresses(otherSeed, 0, 1);
    expect(() =>
      mergePools([
        { name: 'a', entries: pool },
        { name: 'b', entries: other },
      ]),
    ).toThrow('different addresses for #0');
    const moved = [{ index: 9, address: pool[0]?.address }];
    expect(() =>
      mergePools([
        { name: 'a', entries: pool },
        { name: 'b', entries: moved },
      ]),
    ).toThrow('different numbers');
  });

  it('stop on anything that is not a pool file', () => {
    expect(() => mergePools([{ name: 'x', entries: {} }])).toThrow('x is not a pool file');
    expect(() =>
      mergePools([{ name: 'x', entries: [{ index: -1, address: pool[0]?.address }] }]),
    ).toThrow();
    expect(() => mergePools([{ name: 'x', entries: [{ index: 0, address: '0x12' }] }])).toThrow();
  });

  it('are found in every folder given, and nothing else is read', () => {
    const one = folder();
    const two = folder();
    writeFileSync(join(one, 'pool-0-1.json'), JSON.stringify(pool.slice(0, 2)));
    writeFileSync(join(two, 'pool-2-3.json'), JSON.stringify(pool.slice(2)));
    writeFileSync(join(two, 'notes.json'), '{not json');
    expect(loadPools([one, two, join(one, 'missing')])).toEqual({
      files: ['pool-0-1.json', 'pool-2-3.json'],
      pool,
    });
  });

  it('give the next number after the last one', () => {
    expect(nextFrom([])).toBe(0);
    expect(nextFrom(pool)).toBe(4);
    expect(nextFrom([{ index: 7, address: pool[0]?.address as string }])).toBe(8);
  });

  it('become the SQL to paste in Supabase, addresses only', () => {
    expect(poolSql(pool.slice(0, 2))).toBe(
      `select private.import_deposit_addresses('${JSON.stringify(pool.slice(0, 2))}'::jsonb, 'Pool 0-1 from the wallet tool');\n`,
    );
    expect(() => poolSql([{ index: 0, address: "0x'; drop table x; --" }])).toThrow();
    expect(() => poolSql([{ index: 0, address: USDT_BEP20.address }])).toThrow();
  });
});

describe('batch files', () => {
  it('are the newest ones the panel made, in any folder given', () => {
    const downloads = folder();
    const project = folder();
    const make = (dir: string, name: string, age: number) => {
      const path = join(dir, name);
      writeFileSync(path, 'x');
      const time = new Date(Date.now() - age * 60_000);
      utimesSync(path, time, time);
      return path;
    };
    const newest = make(downloads, 'withdrawals-batch-13.csv', 1);
    const copy = make(downloads, 'withdrawals-batch-12 (1).csv', 2);
    const older = make(project, 'withdrawals-batch-12.csv', 3);
    make(downloads, 'withdrawals-batch-12-results.csv', 0);
    make(downloads, 'withdrawals-batch-x.csv', 0);
    make(downloads, 'other.csv', 0);
    expect(findBatchFiles([downloads, project]).map((found) => found.path)).toEqual([
      newest,
      copy,
      older,
    ]);
    expect(isFoundBatch(newest, [downloads, project])).toBe(true);
    expect(isFoundBatch(join(downloads, 'other.csv'), [downloads, project])).toBe(false);
    expect(isFoundBatch(join(downloads, '..', 'withdrawals-batch-13.csv'), [downloads])).toBe(
      false,
    );
  });
});

describe('formatBnb', () => {
  it('shows six decimals at most, rounded down', () => {
    expect(formatBnb(0n)).toBe('0');
    expect(formatBnb(1_000_000_000_000_000_000n)).toBe('1');
    expect(formatBnb(12_345_678_900_000_000n)).toBe('0.012345');
    expect(formatBnb(999_999n)).toBe('0');
  });
});
