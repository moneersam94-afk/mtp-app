import { readFileSync } from 'node:fs';

import { keccak256, toHex } from 'viem';
import { describe, expect, it } from 'vitest';

import {
  CHAIN_ID,
  checkContract,
  checkPool,
  deriveAddresses,
  formatUsdt,
  gasAccount,
  planSweep,
  readConfig,
  USDT_ABI,
  USDT_BEP20,
  type ChainReader,
} from './core.ts';

// The well-known public test seed (Hardhat, Foundry): never holds real money. Its first
// addresses are published, so these vectors do not come from this code.
const testSeed = 'test test test test test test test test test test test junk';

describe('addresses', () => {
  it('derive the standard addresses, in lowercase', () => {
    expect(deriveAddresses(testSeed, 0, 2)).toEqual([
      { index: 0, address: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266' },
      { index: 1, address: '0x70997970c51812dc3a010c7d01b50e0d17dc79c8' },
    ]);
  });

  it('keep the gas account apart from every deposit address', () => {
    const gas = gasAccount(testSeed).address.toLowerCase();
    expect(deriveAddresses(testSeed, 0, 50).map((entry) => entry.address)).not.toContain(gas);
  });

  it('refuse a pool address that does not come from the seed', () => {
    const pool = deriveAddresses(testSeed, 0, 3);
    expect(() => checkPool(testSeed, pool)).not.toThrow();
    const swapped = [...pool.slice(0, 2), { index: 2, address: '0x' + 'a'.repeat(40) }];
    expect(() => checkPool(testSeed, swapped)).toThrow('do not come from this seed: 2');
  });

  it('refuse odd ranges', () => {
    expect(() => deriveAddresses(testSeed, -1, 1)).toThrow();
    expect(() => deriveAddresses(testSeed, 0, 0)).toThrow();
    expect(() => deriveAddresses(testSeed, 0, 10_001)).toThrow();
  });
});

describe('the contract functions the tool knows', () => {
  it('are only balanceOf, transfer, symbol and decimals', () => {
    expect(USDT_ABI.map((entry) => entry.name).sort()).toEqual([
      'balanceOf',
      'decimals',
      'symbol',
      'transfer',
    ]);
  });

  it('never include approve, permit or transferFrom anywhere in the tool', () => {
    for (const file of ['tools/wallet/core.ts', 'tools/wallet/cli.ts']) {
      const source = readFileSync(file, 'utf8').replace(/^\s*(\*|\/\/).*$/gm, '');
      expect(source, file).not.toMatch(
        /\b(approve|permit|transferFrom|increaseAllowance|setApprovalForAll)\b/,
      );
    }
  });
});

describe('readConfig', () => {
  const good = {
    vault: '0x' + 'B'.repeat(40),
    rpcs: ['https://a.test', 'https://b.test'],
    minSweep: '5.5',
  };

  it('reads the vault, two providers and the minimum in 18-decimal units', () => {
    expect(readConfig(good)).toEqual({
      vault: '0x' + 'b'.repeat(40),
      rpcs: ['https://a.test', 'https://b.test'],
      minSweepUnits: 5_500_000_000_000_000_000n,
    });
  });

  it.each([
    [{ ...good, vault: '0x123' }, 'vault'],
    [{ ...good, vault: USDT_BEP20.address }, 'USDT contract'],
    [{ ...good, rpcs: ['https://a.test'] }, 'rpcs'],
    [{ ...good, rpcs: ['https://a.test', 'https://a.test'] }, 'rpcs'],
    [{ ...good, rpcs: ['http://a.test', 'https://b.test'] }, 'rpcs'],
    [{ ...good, minSweep: '-1' }, 'minSweep'],
    [{ ...good, minSweep: '1.1234567' }, 'minSweep'],
  ])('refuses %j', (raw, message) => {
    expect(() => readConfig(raw)).toThrow(message);
  });
});

/** A provider that tells the truth unless told otherwise. */
function fakeReader(
  overrides: Partial<ChainReader> = {},
  balances: Record<string, bigint> = {},
): ChainReader {
  return {
    name: 'fake',
    chainId: async () => CHAIN_ID,
    code: async () => officialCode,
    symbol: async () => 'USDT',
    decimals: async () => 18,
    usdtBalance: async (address) => balances[address] ?? 0n,
    ...overrides,
  };
}

// Any code whose hash we pin for the test, standing in for the real contract's code.
const officialCode = toHex('official usdt code');

describe('checkContract', () => {
  const hash = keccak256(officialCode);

  it('accepts only when every provider describes the official contract', async () => {
    await expect(checkContract([fakeReader(), fakeReader()], hash)).resolves.toBeUndefined();
    await expect(
      checkContract([fakeReader(), fakeReader({ chainId: async () => 97 })], hash),
    ).rejects.toThrow('not BNB Smart Chain');
    await expect(
      checkContract([fakeReader({ code: async () => toHex('a copy') })], hash),
    ).rejects.toThrow('not the official USDT');
    await expect(checkContract([fakeReader({ code: async () => '0x' })], hash)).rejects.toThrow(
      'not the official USDT',
    );
    await expect(
      checkContract([fakeReader({ symbol: async () => 'USDT.e' })], hash),
    ).rejects.toThrow('symbol');
    await expect(checkContract([fakeReader({ decimals: async () => 6 })], hash)).rejects.toThrow(
      'decimals',
    );
  });

  it('checks against the pinned hash unless told otherwise', async () => {
    await expect(checkContract([fakeReader()])).rejects.toThrow('not the official USDT');
  });

  it('pins the hash read from two providers on 2026-12-04', () => {
    expect(USDT_BEP20.codeHash).toBe(
      '0x97a48aa4c129657440dafdacd4c836389734d28cc4a0ca7403e68da660a74a59',
    );
    expect(USDT_BEP20.address).toBe('0x55d398326f99059ff775485246999027b3197955');
  });
});

describe('planSweep', () => {
  const pool = deriveAddresses(testSeed, 0, 4);
  const [a, b, c, d] = pool.map((entry) => entry.address) as [string, string, string, string];
  const units = (whole: bigint) => whole * 10n ** 18n;

  it('sweeps balances at or above the minimum that both providers agree on', async () => {
    const balances = { [a]: units(50n), [b]: units(5n), [c]: units(4n) };
    const plan = await planSweep(
      [fakeReader({}, balances), fakeReader({}, { ...balances, [d]: units(9n) })],
      pool,
      units(5n),
    );
    expect(plan.items.map((item) => [item.index, item.units])).toEqual([
      [0, units(50n)],
      [1, units(5n)],
    ]);
    expect(plan.disputed.map((entry) => entry.index)).toEqual([3]);
  });
});

describe('formatUsdt', () => {
  it('shows every decimal', () => {
    expect(formatUsdt(1_500_000_000_000_000_001n)).toBe('1.500000000000000001');
    expect(formatUsdt(10n ** 18n)).toBe('1');
  });
});
