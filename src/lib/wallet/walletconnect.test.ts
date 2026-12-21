import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAddress, type EIP1193Provider } from 'viem';
import { connectWalletConnect, signWalletMessage } from './web3';

const init = vi.hoisted(() => vi.fn());
vi.mock('@walletconnect/universal-provider', () => ({
  UniversalProvider: { init },
}));

const address = getAddress('0x' + 'a'.repeat(40));
const uri = 'wc:fake-topic@2?relay-protocol=irn';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function connection({ existing = false, signOnly = true } = {}) {
  const confirmation = deferred<void>();
  const pairing = deferred<void>();
  const listeners = new Map<string, (value: string) => void>();
  const session = {
    topic: 'approved-topic',
    namespaces: {
      eip155: {
        accounts: ['eip155:56:' + address],
        methods: signOnly ? ['personal_sign'] : ['personal_sign', 'eth_sendTransaction'],
      },
    },
  };
  const provider = {
    session: existing ? session : (undefined as typeof session | undefined),
    on: vi.fn((event: string, listener: (value: string) => void) => listeners.set(event, listener)),
    removeListener: vi.fn((event: string) => listeners.delete(event)),
    disconnect: vi.fn(async () => {
      provider.session = undefined;
    }),
    connect: vi.fn(async () => {
      listeners.get('display_uri')?.(uri);
      pairing.resolve();
      await confirmation.promise;
      provider.session = session;
    }),
    setDefaultChain: vi.fn(),
    request: vi.fn(async () => 'signature'),
    client: {
      disconnect: vi.fn(async () => {
        provider.session = undefined;
      }),
      core: {
        relayer: { connected: false, connecting: false, transportOpen: vi.fn(async () => {}) },
        expirer: { set: vi.fn() },
      },
    },
  };
  init.mockResolvedValue(provider);
  return { provider, confirmation, pairing };
}

beforeEach(() => {
  init.mockReset();
  vi.stubGlobal(
    'window',
    Object.assign(new EventTarget(), { location: { origin: 'https://example.test' } }),
  );
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
});

afterEach(() => vi.unstubAllGlobals());

describe('WalletConnect authentication session', () => {
  it('replaces a restored session, requests only signing, and recovers the same pairing on foreground', async () => {
    const { provider, confirmation, pairing } = connection({ existing: true });
    const showUri = vi.fn();
    const connecting = connectWalletConnect('project', showUri, { signOnly: true });
    await pairing.promise;
    expect(provider.client.disconnect).toHaveBeenCalledOnce();
    expect(init).toHaveBeenCalledWith(expect.objectContaining({ customStoragePrefix: 'k4t-auth' }));
    expect(provider.connect).toHaveBeenCalledWith({
      namespaces: {
        eip155: expect.objectContaining({ chains: ['eip155:56'], methods: ['personal_sign'] }),
      },
    });
    expect(showUri).toHaveBeenCalledWith(uri);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(provider.client.core.relayer.transportOpen).toHaveBeenCalledOnce();
    confirmation.resolve();
    const wallet = await connecting;
    expect(wallet.address).toBe(address);
    expect(wallet.walletConnect).toBe(true);
    expect(provider.request).not.toHaveBeenCalled();
    expect(provider.connect).toHaveBeenCalledOnce();
    await expect(
      wallet.provider.request({
        method: 'eth_sendTransaction',
        params: [{ from: address, to: address, value: '0x0' }],
      }),
    ).rejects.toThrow('unsupportedWalletMethod');
  });

  it('expires only the cancelled pairing and disconnects if it is approved late', async () => {
    const { provider, confirmation, pairing } = connection();
    const controller = new AbortController();
    const showUri = vi.fn();
    const connecting = connectWalletConnect('project', showUri, {
      signOnly: true,
      signal: controller.signal,
    });
    const result = expect(connecting).rejects.toMatchObject({ name: 'AbortError' });
    await pairing.promise;
    controller.abort();
    expect(provider.client.core.expirer.set).toHaveBeenCalledExactlyOnceWith('fake-topic', 0);
    confirmation.resolve();
    await result;
    expect(provider.client.disconnect).toHaveBeenCalledExactlyOnceWith({
      topic: 'approved-topic',
      reason: { code: 6000, message: 'User disconnected' },
    });
    expect(provider.disconnect).not.toHaveBeenCalled();
    expect(provider.request).not.toHaveBeenCalled();
  });

  it('preserves existing transaction-capable sessions for non-authentication callers', async () => {
    const { provider } = connection({ existing: true, signOnly: false });
    const wallet = await connectWalletConnect('project', vi.fn());
    expect(wallet.address).toBe(address);
    expect(provider.disconnect).not.toHaveBeenCalled();
    expect(provider.connect).not.toHaveBeenCalled();
    expect(init).not.toHaveBeenCalledWith(
      expect.objectContaining({ customStoragePrefix: 'k4t-auth' }),
    );
  });

  it('does not issue a signing request when cancelled during the chain/address check', async () => {
    const account = deferred<string[]>();
    const reachedAccount = deferred<void>();
    const request = vi.fn(async ({ method }: { method: string }) => {
      if (method === 'eth_chainId') return '0x38';
      if (method === 'eth_accounts') {
        reachedAccount.resolve();
        return account.promise;
      }
      throw Error(method);
    });
    const controller = new AbortController();
    const signing = signWalletMessage(
      { address, provider: { request } as unknown as EIP1193Provider },
      'message',
      controller.signal,
    );
    const result = expect(signing).rejects.toMatchObject({ name: 'AbortError' });
    await reachedAccount.promise;
    controller.abort();
    account.resolve([address]);
    await result;
    expect(request.mock.calls.some(([call]) => call.method === 'personal_sign')).toBe(false);
  });
});
