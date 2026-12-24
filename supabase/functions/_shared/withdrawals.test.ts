import { describe, expect, it } from 'vitest';

import { USDT_BEP20, type RpcLog } from './chain.ts';
import { fakeChain, transfer } from './fake-chain.ts';
import {
  checkWithdrawals,
  judgeReceipt,
  netUnits,
  type CheckOutcome,
  type WithdrawalStore,
  type WithdrawalToCheck,
} from './withdrawals.ts';

const payout = `0x${'5e'.repeat(20)}`;
const user = `0x${'a1'.repeat(20)}`;
const tx = `0x${'ab'.repeat(32)}`;
const check: WithdrawalToCheck = { id: 31, tx_hash: tx, address: user, net: '96.000000' };
const senders = new Set([payout]);
const usdt = (amount: string) => netUnits(amount);

const paid = (options: Partial<Parameters<typeof transfer>[0]> = {}): RpcLog =>
  transfer({ from: payout, to: user, units: usdt('96'), block: 100n, tx: 1, index: 0, ...options });
const receipt = (logs: RpcLog[], status = '0x1', block = 100n) => ({
  status,
  blockNumber: `0x${block.toString(16)}`,
  logs,
});

describe('judgeReceipt', () => {
  it('accepts one finalized USDT transfer of the net, from a sender to the address', () => {
    expect(judgeReceipt(receipt([paid()]), 100n, check, senders)).toEqual({
      outcome: 'sent',
      block: '100',
      from: payout,
      to: user,
      amount: '96',
      detail: null,
    });
  });

  it('waits while there is no receipt, or its block is not final', () => {
    expect(judgeReceipt(null, 100n, check, senders).outcome).toBe('pending');
    expect(judgeReceipt(receipt([paid()]), 99n, check, senders).outcome).toBe('pending');
  });

  it('flags a failed transaction', () => {
    expect(judgeReceipt(receipt([], '0x0'), 100n, check, senders)).toMatchObject({
      outcome: 'failed',
      block: '100',
    });
  });

  it.each<[string, RpcLog[], string]>([
    ['another token', [paid({ contract: `0x${'c0'.repeat(20)}` })], '0 USDT transfers'],
    ['two transfers', [paid(), paid({ index: 1 })], '2 USDT transfers'],
    [
      'an unknown sender',
      [paid({ from: `0x${'99'.repeat(20)}` })],
      'Not from a registered address',
    ],
    ['another address', [paid({ to: `0x${'b1'.repeat(20)}` })], 'To another address'],
    ['one unit less', [paid({ units: usdt('96') - 1n })], 'Not the net amount'],
    ['the gross amount', [paid({ units: usdt('100') })], 'Not the net amount'],
  ])('flags %s as a mismatch, saying what was found', (_, logs, detail) => {
    const found = judgeReceipt(receipt(logs), 100n, check, senders);
    expect(found.outcome).toBe('mismatch');
    expect(found.detail).toContain(detail);
  });

  it('ignores a removed log', () => {
    expect(
      judgeReceipt(receipt([{ ...paid(), removed: true }]), 100n, check, senders).outcome,
    ).toBe('mismatch');
  });

  it('reads the net to the last unit', () => {
    expect(netUnits('0.000001')).toBe(10n ** 12n);
    expect(netUnits('96.5')).toBe(965n * 10n ** 17n);
    expect(() => netUnits('-1')).toThrow();
  });
});

describe('checkWithdrawals', () => {
  const store = (checks: WithdrawalToCheck[]) => {
    const reports: [number, CheckOutcome][] = [];
    const value: WithdrawalStore = {
      checks: async () => checks,
      senders: async () => [payout.toUpperCase().replace('0X', '0x')],
      report: async (c, found) => {
        reports.push([c.id, found]);
        return found.outcome;
      },
    };
    return { value, reports };
  };
  const chain = (logs: RpcLog[], finalized = 100n) =>
    fakeChain({
      finalized,
      logs: [],
      receipts: { [tx]: { status: '0x1', blockNumber: 100n, logs } },
    });

  it('reports a payment both providers agree on', async () => {
    const { value, reports } = store([check]);
    const one = chain([paid()]);
    const two = chain([paid()]);
    const result = await checkWithdrawals({
      store: value,
      primaryRpc: 'https://one',
      secondaryRpc: 'https://two',
      fetcher: (url, init) => (url === 'https://one' ? one.fetch(url, init) : two.fetch(url, init)),
    });
    expect(result).toEqual({ checked: 1, outcomes: { '31': 'sent' }, disputed: [] });
    expect(reports[0]?.[1]).toMatchObject({ outcome: 'sent', amount: '96' });
  });

  it('starts no check once its time is up', async () => {
    const { value, reports } = store([check]);
    const one = chain([paid()]);
    const result = await checkWithdrawals({
      store: value,
      primaryRpc: 'https://one',
      secondaryRpc: 'https://two',
      fetcher: one.fetch,
      hasTime: () => false,
    });
    expect(result.checked).toBe(0);
    expect(reports).toEqual([]);
  });

  it('decides nothing when the providers disagree', async () => {
    const { value, reports } = store([check]);
    const one = chain([paid()]);
    const two = chain([paid({ units: usdt('95') })]);
    const result = await checkWithdrawals({
      store: value,
      primaryRpc: 'https://one',
      secondaryRpc: 'https://two',
      fetcher: (url, init) => (url === 'https://one' ? one.fetch(url, init) : two.fetch(url, init)),
    });
    expect(result.disputed).toEqual([31]);
    expect(reports[0]?.[1].outcome).toBe('pending');
  });

  it('waits until the block is final on both providers', async () => {
    const { value, reports } = store([check]);
    const one = chain([paid()], 100n);
    const two = chain([paid()], 99n);
    await checkWithdrawals({
      store: value,
      primaryRpc: 'https://one',
      secondaryRpc: 'https://two',
      fetcher: (url, init) => (url === 'https://one' ? one.fetch(url, init) : two.fetch(url, init)),
    });
    expect(reports[0]?.[1].outcome).toBe('pending');
  });

  it('asks no provider anything when there is nothing to check', async () => {
    const { value } = store([]);
    const one = chain([]);
    await checkWithdrawals({
      store: value,
      primaryRpc: 'https://one',
      secondaryRpc: 'https://two',
      fetcher: one.fetch,
    });
    expect(one.calls).toEqual([]);
  });

  it('needs two different providers', async () => {
    const { value } = store([check]);
    await expect(
      checkWithdrawals({ store: value, primaryRpc: 'https://one', secondaryRpc: 'https://one' }),
    ).rejects.toThrow('Two different RPC providers are required');
  });

  it('uses the official USDT contract only', () => {
    expect(paid().address).toBe(USDT_BEP20.address);
  });
});
