import { describe, expect, it, vi } from 'vitest';
import { decodeFunctionData, erc20Abi, getAddress, type EIP1193Provider, type Hex } from 'viem';
import {
  connectWallet,
  switchToBsc,
  directDepositAmount,
  maxDirectDeposit,
  sufficientGas,
  sendUsdtTransfer,
  USDT,
} from './web3';

const address = getAddress('0x' + 'a'.repeat(40));

function walletProvider(initialChainId: string, activeAddress = address) {
  let chainId = initialChainId;
  const request = vi.fn(async ({ method }: { method: string }) => {
    if (method === 'eth_chainId') return chainId;
    if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [activeAddress];
    if (method === 'wallet_switchEthereumChain') {
      chainId = '0x38';
      return null;
    }
    throw new Error(method);
  });
  return { request, provider: { request } as unknown as EIP1193Provider };
}

describe('external wallet connection', () => {
  it('uses the selected wallet and switches to BSC before signing or sending', async () => {
    const { provider, request } = walletProvider('0x1');
    const connected = await connectWallet(provider);
    expect(connected.address).toBe(address);
    await switchToBsc(connected);
    expect(request.mock.calls.map(([call]) => call)).toContainEqual({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: '0x38' }],
    });
    expect(request.mock.calls.some(([call]) => call.method === 'eth_sendTransaction')).toBe(false);
  });
  it('rejects a wallet whose active account changed', async () => {
    const { provider } = walletProvider('0x38', getAddress('0x' + 'b'.repeat(40)));
    await expect(switchToBsc({ provider, address })).rejects.toThrow('walletChanged');
  });
});

describe('direct deposit preflight', () => {
  const one = 10n ** 18n;
  it('checks minimum, precision and balance without floating point', () => {
    expect(directDepositAmount('10', '10', 10n * one)).toEqual({ amount: 10n * one });
    expect(directDepositAmount('9.999999', '10', 10n * one)).toEqual({ error: 'minimum' });
    expect(directDepositAmount('0', '0', 10n * one)).toEqual({ error: 'amountError' });
    expect(directDepositAmount('0.000001', '0', one)).toEqual({ amount: 10n ** 12n });
    expect(directDepositAmount('10.0000001', '10', 20n * one)).toEqual({ error: 'amountError' });
    expect(directDepositAmount('11', '10', 10n * one)).toEqual({ error: 'insufficientUsdt' });
    expect(directDepositAmount('1e8', '10', 20n * one)).toEqual({ error: 'amountError' });
    expect(maxDirectDeposit(10n * one + 999999999999n)).toBe(10n * one);
  });
  it('requires enough BNB for the estimated gas', () => {
    expect(sufficientGas(100n, 10n, 10n)).toBe(true);
    expect(sufficientGas(99n, 10n, 10n)).toBe(false);
    expect(sufficientGas(100n, 0n, 1n)).toBe(false);
  });
});

describe('direct transfer wallet request', () => {
  const destination = getAddress('0x' + 'c'.repeat(40));
  const tx = ('0x' + '1'.repeat(64)) as Hex;
  function sender(reject: boolean) {
    const request = vi.fn(async ({ method }: { method: string; params?: unknown[] }) => {
      if (method === 'eth_chainId') return '0x38';
      if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [address];
      if (method === 'eth_sendTransaction') {
        if (reject) throw Object.assign(new Error('User rejected request'), { code: 4001 });
        return tx;
      }
      throw Error(method);
    });
    return { request, provider: { request } as unknown as EIP1193Provider };
  }
  it('asks for one transfer of the official token with the exact destination and amount', async () => {
    const { request, provider } = sender(false);
    const amount = 10n ** 19n;
    await expect(sendUsdtTransfer({ address, provider }, destination, amount)).resolves.toBe(tx);
    const calls = request.mock.calls
      .map(([call]) => call)
      .filter((call) => call.method === 'eth_sendTransaction');
    expect(calls).toHaveLength(1);
    const transaction = calls[0]!.params![0] as { from: string; to: string; data: Hex };
    expect(transaction.from.toLowerCase()).toBe(address.toLowerCase());
    expect(transaction.to.toLowerCase()).toBe(USDT.toLowerCase());
    expect(decodeFunctionData({ abi: erc20Abi, data: transaction.data })).toEqual({
      functionName: 'transfer',
      args: [destination, amount],
    });
  });
  it('does not retry or submit a transfer after wallet rejection', async () => {
    const { request, provider } = sender(true);
    await expect(
      sendUsdtTransfer({ address, provider }, destination, 10n ** 19n),
    ).rejects.toThrow();
    expect(
      request.mock.calls
        .map(([call]) => call)
        .filter((call) => call.method === 'eth_sendTransaction'),
    ).toHaveLength(1);
  });
});
