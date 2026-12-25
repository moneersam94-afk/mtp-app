import {
  createPublicClient,
  createWalletClient,
  custom,
  erc20Abi,
  getAddress,
  http,
  parseUnits,
  type Address,
  type EIP1193Provider,
} from 'viem';
import { bsc } from 'viem/chains';
import { authMark } from '@/lib/auth/timing';

export const USDT = '0x55d398326f99059fF775485246999027B3197955' as const;
export const CHAIN = bsc;
export const chainReader = () => createPublicClient({ chain: bsc, transport: http() });

export type WalletConnection = {
  provider: EIP1193Provider;
  address: Address;
  disconnect?: () => Promise<void>;
  walletConnect?: boolean;
  resume?: () => void;
};
type Discovery = { info: { uuid: string; name: string; rdns: string }; provider: EIP1193Provider };

declare global {
  interface Window {
    ethereum?: EIP1193Provider;
  }
}

export function discoverWallets(onWallet: (wallet: Discovery) => void) {
  const handler = (event: Event) => onWallet((event as CustomEvent<Discovery>).detail);
  window.addEventListener('eip6963:announceProvider', handler);
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  return () => window.removeEventListener('eip6963:announceProvider', handler);
}

export async function connectWallet(provider: EIP1193Provider): Promise<WalletConnection> {
  const accounts = await provider.request({ method: 'eth_requestAccounts' });
  if (!accounts[0]) throw new Error('walletDisconnected');
  return { provider, address: getAddress(accounts[0]) };
}

export async function connectWalletConnect(
  projectId: string,
  onUri: (uri: string) => void,
  { signal, signOnly = false }: { signal?: AbortSignal; signOnly?: boolean } = {},
): Promise<WalletConnection> {
  authMark('walletconnect.import.start');
  const { UniversalProvider } = await import('@walletconnect/universal-provider');
  signal?.throwIfAborted();
  authMark('walletconnect.init.start');
  const provider = await UniversalProvider.init({
    projectId,
    metadata: {
      name: 'King4Trade',
      description: 'King4Trade wallet',
      url: window.location.origin,
      icons: [window.location.origin + '/icons/icon-192.png'],
    },
    // Auth sessions are stored separately from wallet/deposit sessions.
    ...(signOnly ? { customStoragePrefix: 'k4t-auth' } : {}),
    telemetryEnabled: false,
    logger: 'silent',
  });
  const chain = 'eip155:56';
  const methods = signOnly ? ['personal_sign'] : ['personal_sign', 'eth_sendTransaction'];
  authMark('walletconnect.init.ready');
  signal?.throwIfAborted();

  // Native iOS wallet approval can complete while this tab is suspended. Keep the
  // existing proposal and reopen its relay only if the SDK has lost the transport.
  const resume = () => {
    const relay = provider.client.core.relayer;
    if (!relay.connected && !relay.connecting) void relay.transportOpen().catch(() => {});
  };
  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      authMark('walletconnect.foreground');
      resume();
    } else authMark('walletconnect.background');
  };
  let pairingTopic: string | undefined;
  const displayUri = (uri: string) => {
    pairingTopic = /^wc:([^@]+)@/.exec(uri)?.[1];
    if (signal?.aborted) {
      cancel();
      return;
    }
    authMark('walletconnect.pairing.ready');
    onUri(uri);
  };
  const cancel = () => {
    // abortPairingAttempt() is a no-op in UniversalProvider 2.26.2. Expire
    // this specific proposal's pairing locally and close a late-approved session.
    if (pairingTopic) provider.client.core.expirer.set(pairingTopic, 0);
  };
  const supportsSession = () =>
    Object.values(provider.session?.namespaces ?? {}).some(
      (namespace) =>
        namespace.accounts.some((account) => account.startsWith(chain + ':')) &&
        methods.every((method) => namespace.methods.includes(method)),
    );
  const disconnectSession = async () => {
    const topic = provider.session?.topic;
    if (!topic) return;
    try {
      // UniversalProvider.disconnect() expires every pairing on its client.
      // A cancelled attempt must not invalidate a newer attempt's pairing.
      await provider.client.disconnect({
        topic,
        reason: { code: 6000, message: 'User disconnected' },
      });
    } catch {
      provider.client.core.expirer.set(topic, 0);
    } finally {
      if (provider.session?.topic === topic) delete provider.session;
    }
  };
  provider.on('display_uri', displayUri);
  signal?.addEventListener('abort', cancel, { once: true });
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pageshow', resume);
  try {
    // A new authentication attempt must ask the user which wallet to use. Reusing
    // an old session silently could send a signing request to an unrelated wallet.
    if (provider.session && (signOnly || !supportsSession())) {
      await disconnectSession();
      delete provider.namespaces;
      delete provider.optionalNamespaces;
      delete provider.sessionProperties;
      delete provider.scopedProperties;
    }
    signal?.throwIfAborted();
    if (!provider.session) {
      authMark('walletconnect.pairing.start');
      await provider.connect({
        namespaces: {
          eip155: {
            chains: [chain],
            methods,
            events: ['accountsChanged', 'chainChanged'],
            rpcMap: { '56': bsc.rpcUrls.default.http[0]! },
          },
        },
      });
    }
    if (signal?.aborted) {
      await disconnectSession();
      signal.throwIfAborted();
    }
    if (!supportsSession()) throw new Error('wrongNetwork');
    provider.setDefaultChain(chain);
    // Universal Provider returns a decimal chain identifier; EIP-1193 expects hex.
    const compatible = {
      request: async (args: { method: string; params?: unknown[] | Record<string, unknown> }) => {
        if (
          signOnly &&
          ![
            'eth_chainId',
            'eth_accounts',
            'eth_requestAccounts',
            'personal_sign',
            'wallet_switchEthereumChain',
            'wallet_addEthereumChain',
          ].includes(args.method)
        ) {
          throw new Error('unsupportedWalletMethod');
        }
        const result = await provider.request({ method: args.method, params: args.params }, chain);
        return args.method === 'eth_chainId' ? '0x' + Number(result).toString(16) : result;
      },
      on: provider.on.bind(provider),
      removeListener: provider.removeListener.bind(provider),
    } as unknown as EIP1193Provider;
    // The approved CAIP-10 account is already available from the SDK. A second
    // eth_requestAccounts request is unnecessary after the session approval.
    const account = Object.values(provider.session!.namespaces)
      .flatMap((namespace) => namespace.accounts)
      .find((item) => item.startsWith(chain + ':'));
    if (!account) throw new Error('walletDisconnected');
    authMark('walletconnect.session.ready');
    return {
      provider: compatible,
      address: getAddress(account.slice(chain.length + 1)),
      disconnect: signOnly ? disconnectSession : () => provider.disconnect(),
      walletConnect: true,
      resume,
    };
  } finally {
    provider.removeListener('display_uri', displayUri);
    signal?.removeEventListener('abort', cancel);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pageshow', resume);
  }
}

export async function switchToBsc(wallet: WalletConnection) {
  const client = createWalletClient({ transport: custom(wallet.provider), chain: bsc });
  const chainId = await client.getChainId();
  if (chainId !== bsc.id) {
    try {
      await client.switchChain({ id: bsc.id });
    } catch (error) {
      if ((error as { code?: number }).code !== 4902) throw error;
      await client.addChain({ chain: bsc });
      await client.switchChain({ id: bsc.id });
    }
  }
  if ((await client.getChainId()) !== bsc.id) throw new Error('wrongNetwork');
  const accounts = await client.getAddresses();
  if (accounts[0]?.toLowerCase() !== wallet.address.toLowerCase()) throw new Error('walletChanged');
  return client;
}

export async function externalBalances(address: Address) {
  const client = chainReader();
  const [usdt, bnb] = await Promise.all([
    client.readContract({
      address: USDT,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [address],
    }),
    client.getBalance({ address }),
  ]);
  return { usdt, bnb };
}

export async function signWalletMessage(
  wallet: WalletConnection,
  message: string,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const client = await switchToBsc(wallet);
  signal?.throwIfAborted();
  return client.signMessage({ account: wallet.address, message });
}

const USDT_UNIT = 10n ** 18n;
const LEDGER_PRECISION = 10n ** 12n;
const MAX_DEPOSIT_AMOUNT = 100_000_000_000_000n * USDT_UNIT - LEDGER_PRECISION;

/** The deposit ledger records six decimal places. Do not transfer uncreditable precision. */
export function maxDirectDeposit(balance: bigint) {
  const rounded = (balance / LEDGER_PRECISION) * LEDGER_PRECISION;
  return rounded < MAX_DEPOSIT_AMOUNT ? rounded : MAX_DEPOSIT_AMOUNT;
}
export function directDepositAmount(input: string, minimum: string, balance: bigint) {
  if (!/^(0|[1-9][0-9]{0,13})(\.[0-9]{1,6})?$/.test(input))
    return { error: 'amountError' } as const;
  const amount = parseUnits(input, 18);
  if (amount === 0n) return { error: 'amountError' } as const;
  if (amount < parseUnits(minimum, 18)) return { error: 'minimum' } as const;
  if (amount > balance) return { error: 'insufficientUsdt' } as const;
  return { amount } as const;
}
export const sufficientGas = (bnb: bigint, gas: bigint, gasPrice: bigint) =>
  gas > 0n && gasPrice > 0n && bnb >= gas * gasPrice;

/** The only financial wallet call: a single standard ERC-20 transfer to the assigned address. */
export async function sendUsdtTransfer(
  wallet: WalletConnection,
  destination: Address,
  amount: bigint,
) {
  const client = await switchToBsc(wallet);
  return client.writeContract({
    account: wallet.address,
    chain: CHAIN,
    address: USDT,
    abi: erc20Abi,
    functionName: 'transfer',
    args: [destination, amount],
  });
}
