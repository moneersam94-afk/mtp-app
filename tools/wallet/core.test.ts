import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';

import { keccak256, toHex } from 'viem';
import { describe, expect, it } from 'vitest';

import {
  CHAIN_ID,
  checkContract,
  checkPool,
  decideSigned,
  deriveAddresses,
  formatUsdt,
  gasAccount,
  parseBatch,
  payoutAccount,
  planSweep,
  readConfig,
  resultsCsv,
  shortFingerprint,
  usdtUnits,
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
    const files = readdirSync('tools/wallet', { recursive: true, encoding: 'utf8' })
      .filter((name) => /\.(ts|js)$/.test(name) && !name.endsWith('.test.ts'))
      .map((name) => `tools/wallet/${name.replaceAll('\\', '/')}`);
    expect(files).toEqual(
      expect.arrayContaining(['tools/wallet/actions.ts', 'tools/wallet/ui/app.js']),
    );
    for (const file of files) {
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

describe('sending withdrawals (task 1.8b)', () => {
  const a = '0x' + 'a1'.repeat(20);
  const b = '0x' + 'b1'.repeat(20);
  const file = `batch,withdrawal,to,amount_usdt\n7,31,${a},96.000000\n7,32,${b},0.5\n`;

  it('keep the payout account apart from deposits and the gas account', () => {
    const payout = payoutAccount(testSeed).address.toLowerCase();
    expect(payout).not.toBe(gasAccount(testSeed).address.toLowerCase());
    expect(deriveAddresses(testSeed, 0, 50).map((entry) => entry.address)).not.toContain(payout);
  });

  it('read a batch file and its fingerprint, the sha256 of the file as it is', () => {
    const batch = parseBatch(file);
    expect(batch.id).toBe(7);
    expect(batch.fingerprint).toBe(createHash('sha256').update(file).digest('hex'));
    expect(batch.rows).toEqual([
      { withdrawal: 31, to: a, amount: '96.000000', units: 96n * 10n ** 18n },
      { withdrawal: 32, to: b, amount: '0.5', units: 5n * 10n ** 17n },
    ]);
    expect(formatUsdt(batch.totalUnits)).toBe('96.5');
  });

  it('notice any change to the file in its fingerprint', () => {
    const changed = file.replace('96.000000', '96.000001');
    expect(parseBatch(changed).fingerprint).not.toBe(parseBatch(file).fingerprint);
  });

  it('show the fingerprint the way the panel does', () => {
    expect(shortFingerprint('0123456789abcdef' + '0'.repeat(48))).toBe('0123 4567 89ab cdef');
  });

  it.each([
    ['another header', file.replace('amount_usdt', 'amount')],
    ['a cut file', file.slice(0, -1)],
    ['no withdrawals', 'batch,withdrawal,to,amount_usdt\n'],
    ['a line from another batch', file.replace('7,32,', '8,32,')],
    ['the same withdrawal twice', file.replace('7,32,', '7,31,')],
    ['more than six decimals', file.replace('0.5', '0.0000001')],
    ['a zero amount', file.replace('0.5', '0')],
    ['an address in capitals', file.replace(b, '0x' + b.slice(2).toUpperCase())],
    ['the USDT contract', file.replace(b, USDT_BEP20.address)],
    ['the zero address', file.replace(b, '0x' + '0'.repeat(40))],
    ['an extra column', file.replace('0.5', '0.5,1')],
    ['an empty line', file + '\n'],
  ])('refuse %s', (_, text) => {
    expect(() => parseBatch(text)).toThrow();
  });

  it('read USDT amounts with at most six decimals', () => {
    expect(usdtUnits('1')).toBe(10n ** 18n);
    expect(usdtUnits('0.000001')).toBe(10n ** 12n);
    expect(() => usdtUnits('1.0000001')).toThrow();
    expect(() => usdtUnits('-1')).toThrow();
    expect(() => usdtUnits('1e3')).toThrow();
  });

  it('never pay a signed withdrawal twice', () => {
    expect(decideSigned('success', true)).toBe('skip');
    expect(decideSigned('success', false)).toBe('skip');
    expect(decideSigned('reverted', true)).toBe('resend');
    expect(decideSigned('missing', false)).toBe('rebroadcast');
    expect(decideSigned('missing', true)).toBe('stop');
  });

  it('write the results file the panel imports', () => {
    expect(resultsCsv([{ withdrawal: 31, hash: '0x' + 'ab'.repeat(32) }])).toBe(
      `withdrawal,tx_hash\n31,0x${'ab'.repeat(32)}\n`,
    );
  });
});
