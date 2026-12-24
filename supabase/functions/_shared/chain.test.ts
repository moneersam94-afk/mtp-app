import { describe, expect, it } from 'vitest';

import {
  ADDRESSES_PER_REQUEST,
  addressTopic,
  agree,
  depositsInRange,
  finalizedBlock,
  parseTransfer,
  TRANSFER_TOPIC,
  unitsToUsdt,
  USDT_BEP20,
  type ChainDeposit,
  type Fetch,
  type RpcLog,
} from './chain.ts';
import { fakeChain, transfer } from './fake-chain.ts';

const ours = '0x' + 'a'.repeat(40);
const stranger = '0x' + 'b'.repeat(40);
const usdt = (value: string) => BigInt(Math.round(Number(value) * 1e6)) * 10n ** 12n;

describe('unitsToUsdt', () => {
  it.each([
    [10n ** 18n, '1'],
    [1_234_567_890_000_000_000n, '1.234567'],
    [1_234_567_990_000_000_000n, '1.234567'],
    [100n * 10n ** 18n, '100'],
    [999_999_999_999n, '0'],
    [1_000_000_000_000n, '0.000001'],
    [123_456_789n * 10n ** 18n, '123456789'],
  ])('%s units are %s USDT, cut and never rounded up', (units, expected) => {
    expect(unitsToUsdt(units)).toBe(expected);
  });
});

describe('parseTransfer', () => {
  const set = new Set([ours]);
  const log = (overrides: Partial<RpcLog> = {}): RpcLog => ({
    ...transfer({ to: ours, units: usdt('25.5'), block: 100n, tx: 1, index: 3 }),
    ...overrides,
  });

  it('reads a USDT transfer to one of our addresses', () => {
    expect(parseTransfer(log(), set)).toEqual({
      id: `0x${'1'.padStart(64, '0')}:3`,
      to: ours,
      amount: '25.5',
      txHash: `0x${'1'.padStart(64, '0')}`,
      blockNumber: 100n,
    });
  });

  it('ignores a token that only calls itself USDT: any other contract', () => {
    expect(parseTransfer(log({ address: '0x' + 'c'.repeat(40) }), set)).toBeNull();
  });

  it('ignores transfers to anyone else', () => {
    const toStranger = transfer({ to: stranger, units: usdt('25'), block: 100n, tx: 1, index: 0 });
    expect(parseTransfer(toStranger, set)).toBeNull();
  });

  it('ignores a transfer of zero and anything the ledger cannot hold, and never rounds up', () => {
    const units = (value: bigint) =>
      parseTransfer(transfer({ to: ours, units: value, block: 100n, tx: 1, index: 0 }), set);
    expect(units(0n)).toBeNull();
    expect(units(10n ** 12n - 1n)).toBeNull();
    expect(units(10n ** 12n)?.amount).toBe('0.000001');
    expect(units(2n * 10n ** 12n - 1n)?.amount).toBe('0.000001');
  });

  it('ignores a removed log, another event, a malformed amount or dust', () => {
    expect(parseTransfer(log({ removed: true }), set)).toBeNull();
    expect(
      parseTransfer(log({ topics: ['0x' + 'd'.repeat(64), ...log().topics.slice(1)] }), set),
    ).toBeNull();
    expect(
      parseTransfer(log({ topics: [...log().topics, '0x' + '0'.repeat(64)] }), set),
    ).toBeNull();
    expect(parseTransfer(log({ data: '0x1234' }), set)).toBeNull();
    expect(
      parseTransfer(log({ data: '0x' + 999n.toString(16).padStart(64, '0') }), set),
    ).toBeNull();
  });

  it('accepts addresses and hashes in any case', () => {
    const upper = log({ address: USDT_BEP20.address.toUpperCase().replace('0X', '0x') });
    expect(parseTransfer(upper, set)?.amount).toBe('25.5');
  });

  it('uses the real Transfer event signature and a padded address topic', () => {
    expect(TRANSFER_TOPIC).toBe(
      '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
    );
    expect(addressTopic(ours.toUpperCase().replace('0X', '0x'))).toBe(
      `0x${'0'.repeat(24)}${'a'.repeat(40)}`,
    );
  });
});

describe('agree', () => {
  const deposit = (id: string, amount = '10'): ChainDeposit => ({
    id,
    to: ours,
    amount,
    txHash: id.split(':')[0] as string,
    blockNumber: 5n,
  });

  it('keeps what both providers report identically', () => {
    expect(agree([deposit('0x1:0')], [deposit('0x1:0')])).toEqual({
      agreed: [deposit('0x1:0')],
      disputed: [],
    });
  });

  it('disputes a deposit only one provider reports, or reports differently', () => {
    expect(agree([deposit('0x1:0'), deposit('0x2:0')], [deposit('0x1:0')])).toEqual({
      agreed: [deposit('0x1:0')],
      disputed: ['0x2:0'],
    });
    expect(agree([], [deposit('0x3:0')]).disputed).toEqual(['0x3:0']);
    expect(agree([deposit('0x4:0', '10')], [deposit('0x4:0', '1000')])).toEqual({
      agreed: [],
      disputed: ['0x4:0'],
    });
  });
});

describe('depositsInRange', () => {
  it('asks for every address, in batches, for the official contract only', async () => {
    const addresses = Array.from(
      { length: ADDRESSES_PER_REQUEST * 2 + 1 },
      (_, i) => '0x' + i.toString(16).padStart(40, '0'),
    );
    const chain = fakeChain({
      finalized: 200n,
      logs: [transfer({ to: addresses.at(-1)!, units: usdt('12'), block: 150n, tx: 9, index: 0 })],
    });
    const found = await depositsInRange('https://rpc.test', 100n, 200n, addresses, chain.fetch);
    expect(found.map((deposit) => deposit.amount)).toEqual(['12']);
    const calls = chain.calls.filter((call) => call.method === 'eth_getLogs');
    expect(calls).toHaveLength(3);
    for (const call of calls) {
      const filter = (call.params[0] ?? {}) as { address: string; topics: unknown[] };
      expect(filter.address).toBe(USDT_BEP20.address);
      expect(filter.topics[0]).toBe(TRANSFER_TOPIC);
    }
  });

  it('does not trust a log outside the range that was asked for', async () => {
    const chain = fakeChain({
      finalized: 200n,
      logs: [transfer({ to: ours, units: usdt('12'), block: 500n, tx: 1, index: 0 })],
      ignoreRange: true,
    });
    expect(await depositsInRange('https://rpc.test', 100n, 200n, [ours], chain.fetch)).toEqual([]);
  });
});

describe('a provider that refuses', () => {
  const url = 'https://rpc.example.test/bsc/secret-key-1234567890';
  const answer =
    (body: string, status = 200): Fetch =>
    async () =>
      new Response(body, { status });
  const refusal = (fetcher: Fetch) =>
    depositsInRange(url, 1n, 2n, [ours], fetcher).then(
      () => 'no error',
      (error: unknown) => String(error),
    );

  it('says what the provider said, whatever the HTTP status', async () => {
    const body = JSON.stringify({ error: { code: -32005, message: 'limit exceeded' } });
    expect(await refusal(answer(body))).toContain('eth_getLogs: HTTP 200 -32005 limit exceeded');
    expect(await refusal(answer(body, 429))).toContain('HTTP 429 -32005 limit exceeded');
    expect(await refusal(answer('<html>Forbidden</html>', 403))).toContain('HTTP 403 no result');
    expect(await refusal(answer('{"result":null}'))).toContain('the answer is not a list');
  });

  it('never shows the URL or its key', async () => {
    const messages = [
      await refusal(answer(JSON.stringify({ error: { message: `Bad request to ${url}` } }))),
      await refusal(
        answer(JSON.stringify({ error: { message: 'secret-key-1234567890 is over' } })),
      ),
      await refusal(async () => {
        throw new TypeError(`error sending request for url (${url})`);
      }),
      await finalizedBlock(url, answer('null', 500)).catch(String),
    ];
    for (const message of messages) {
      expect(message).toContain('RpcError');
      expect(message).not.toContain('secret-key');
      expect(message).not.toContain('example.test');
    }
  });
});
