'use client';

import { useEffect, useRef, useState } from 'react';
import { erc20Abi, formatUnits, getAddress, type Hash } from 'viem';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { TextField } from '@/components/ui/field';
import { Link } from '@/i18n/navigation';
import { supabaseBrowser } from '@/lib/supabase/browser';
import {
  USDT,
  chainReader,
  externalBalances,
  directDepositAmount,
  maxDirectDeposit,
  sufficientGas,
  sendUsdtTransfer,
  switchToBsc,
  type WalletConnection,
} from '@/lib/wallet/web3';
import { WalletPicker } from './wallet-picker';

type Quote = { amount: bigint; gas: bigint; gasPrice: bigint };
type State = 'idle' | 'unknown' | 'pending' | 'confirmed' | 'failed' | 'held' | 'credited';
const rejected = (error: unknown): boolean => {
  const value = error as { code?: number; cause?: unknown; name?: string };
  return (
    value?.code === 4001 ||
    value?.name === 'UserRejectedRequestError' ||
    (value?.cause && rejected(value.cause)) === true
  );
};

export function DirectDeposit({
  linked,
  destination,
  projectId,
  minimum,
}: {
  linked: string;
  destination: string;
  projectId: string;
  minimum: string;
}) {
  const t = useTranslations('web3');
  const [wallet, setWallet] = useState<WalletConnection | null>(null);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [input, setInput] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [hash, setHash] = useState<Hash | null>(null);
  const [state, setState] = useState<State>('idle');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<
    | 'wrongWalletOrNetwork'
    | 'amountError'
    | 'minimum'
    | 'insufficientUsdt'
    | 'insufficientBnb'
    | 'authError'
    | 'rejected'
    | 'rpcError'
    | null
  >(null);
  const submitting = useRef(false);
  const storageKey = 'web3-deposit:' + linked.toLowerCase() + ':' + destination.toLowerCase();
  const target = getAddress(destination);
  useEffect(() => {
    // Local storage also coordinates attempts across tabs.
    const restore = () => {
      const saved = window.localStorage.getItem(storageKey);
      if (saved === 'unknown') setState('unknown');
      else if (saved && /^0x[0-9a-fA-F]{64}$/.test(saved)) {
        setHash(saved as Hash);
        setState('pending');
      }
    };
    const initial = setTimeout(restore, 0);
    const changed = (event: StorageEvent) => {
      if (event.key === storageKey) restore();
    };
    window.addEventListener('storage', changed);
    return () => {
      clearTimeout(initial);
      window.removeEventListener('storage', changed);
    };
  }, [storageKey]);
  useEffect(() => {
    if (!wallet) return;
    const reset = () => {
      setWallet(null);
      setQuote(null);
      setBalance(null);
    };
    wallet.provider.on('accountsChanged', reset);
    wallet.provider.on('chainChanged', reset);
    wallet.provider.on('disconnect', reset);
    return () => {
      wallet.provider.removeListener('accountsChanged', reset);
      wallet.provider.removeListener('chainChanged', reset);
      wallet.provider.removeListener('disconnect', reset);
    };
  }, [wallet]);
  useEffect(() => {
    if (!hash) return;
    let stopped = false;
    async function poll() {
      try {
        const result = await supabaseBrowser().rpc('get_my_web3_deposit_status', { p_hash: hash! });
        if (stopped) return;
        if (result.data === 'credited' || result.data === 'released') {
          setState('credited');
          return;
        }
        if (result.data === 'held') {
          setState('held');
          return;
        }
        const receipt = await chainReader().getTransactionReceipt({ hash: hash! });
        if (!stopped) setState(receipt.status === 'success' ? 'confirmed' : 'failed');
      } catch {
        /* A missing receipt or unavailable RPC remains pending. */
      }
    }
    void poll();
    const timer = setInterval(() => void poll(), 10000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [hash]);
  async function connect(connected: WalletConnection) {
    if (connected.address.toLowerCase() !== linked.toLowerCase()) {
      setError('wrongWalletOrNetwork');
      return;
    }
    try {
      await switchToBsc(connected);
      setBalance((await externalBalances(connected.address)).usdt);
      setWallet(connected);
      setError(null);
    } catch {
      setError('wrongWalletOrNetwork');
    }
  }
  async function review() {
    if (!wallet || busy) return;
    setBusy(true);
    setError(null);
    setQuote(null);
    try {
      const balances = await externalBalances(wallet.address);
      setBalance(balances.usdt);
      const parsed = directDepositAmount(input, minimum, balances.usdt);
      if ('error' in parsed) {
        setError(parsed.error);
        return;
      }
      const { amount } = parsed;
      await switchToBsc(wallet);
      const client = chainReader();
      const [gas, gasPrice] = await Promise.all([
        client.estimateContractGas({
          address: USDT,
          abi: erc20Abi,
          functionName: 'transfer',
          account: wallet.address,
          args: [target, amount],
        }),
        client.getGasPrice(),
      ]);
      if (!sufficientGas(balances.bnb, gas, gasPrice)) {
        setError('insufficientBnb');
        return;
      }
      setQuote({ amount, gas, gasPrice });
    } catch {
      setError('rpcError');
    } finally {
      setBusy(false);
    }
  }
  async function send() {
    if (navigator.locks) {
      await navigator.locks.request(storageKey, { ifAvailable: true }, async (lock) => {
        if (!lock) {
          setState('unknown');
          return;
        }
        await performTransfer();
      });
    } else await performTransfer();
  }
  async function performTransfer() {
    if (!wallet || !quote || submitting.current || state !== 'idle') return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    let invoked = false;
    try {
      // Recheck the approved destination and the linked wallet before the actual prompt.
      const supabase = supabaseBrowser();
      const [assigned, current] = await Promise.all([
        supabase.rpc('get_my_deposit_address'),
        supabase.rpc('get_my_web3_wallet'),
      ]);
      if (
        assigned.error ||
        current.error ||
        assigned.data?.[0]?.address?.toLowerCase() !== destination.toLowerCase() ||
        current.data?.[0]?.address?.toLowerCase() !== linked.toLowerCase()
      ) {
        setError('authError');
        return;
      }
      await switchToBsc(wallet);
      const balances = await externalBalances(wallet.address);
      if (balances.usdt < quote.amount) {
        setError('insufficientUsdt');
        return;
      }
      if (!sufficientGas(balances.bnb, quote.gas, quote.gasPrice)) {
        setError('insufficientBnb');
        return;
      }
      if (window.localStorage.getItem(storageKey)) {
        setState('unknown');
        return;
      }
      window.localStorage.setItem(storageKey, 'unknown');
      invoked = true;
      const transaction = await sendUsdtTransfer(wallet, target, quote.amount);
      window.localStorage.setItem(storageKey, transaction);
      setHash(transaction);
      setState('pending');
      setQuote(null);
    } catch (reason) {
      if (invoked && !rejected(reason)) setState('unknown');
      else {
        if (invoked) window.localStorage.removeItem(storageKey);
        setError(rejected(reason) ? 'rejected' : 'rpcError');
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  function reset() {
    window.localStorage.removeItem(storageKey);
    setHash(null);
    setState('idle');
    setQuote(null);
    setInput('');
  }
  return (
    <section className="flex flex-col gap-3 rounded-2xl bg-card p-5">
      <h2 className="text-lg font-semibold">{t('directDeposit')}</h2>
      <p>{t('depositInfo')}</p>
      {error && <Notice kind="error" title={t(error)} />}
      {state !== 'idle' ? (
        <>
          <Notice title={t(state)} />
          {hash && (
            <a
              className="font-mono text-sm break-all underline"
              dir="ltr"
              href={'https://bscscan.com/tx/' + hash}
              target="_blank"
              rel="noreferrer"
            >
              {hash}
            </a>
          )}
          <Link href="/real/wallet/history" className="underline">
            {t('history')}
          </Link>
          {['confirmed', 'failed', 'held', 'credited'].includes(state) && (
            <Button variant="secondary" onClick={reset}>
              {t('newDeposit')}
            </Button>
          )}
          {state === 'unknown' && (
            <Button variant="secondary" onClick={reset}>
              {t('checkedWallet')}
            </Button>
          )}
        </>
      ) : !wallet ? (
        <WalletPicker
          projectId={projectId}
          disabled={busy}
          onConnect={connect}
          onError={() => setError('wrongWalletOrNetwork')}
        />
      ) : (
        <>
          <bdi dir="ltr" className="text-sm break-all">
            {linked}
          </bdi>
          {!quote ? (
            <>
              <TextField
                label={t('amount')}
                inputMode="decimal"
                value={input}
                onChange={(event) => setInput(event.target.value)}
              />
              <Button
                variant="secondary"
                disabled={balance === null}
                onClick={() => setInput(formatUnits(maxDirectDeposit(balance ?? 0n), 18))}
              >
                {t('max')}
              </Button>
              <Button busy={busy} onClick={() => void review()}>
                {t('review')}
              </Button>
            </>
          ) : (
            <>
              <dl className="space-y-2">
                <div>
                  <dt>{t('network')}</dt>
                  <dd>BNB Smart Chain (BEP20)</dd>
                </div>
                <div>
                  <dt>{t('destination')}</dt>
                  <dd dir="ltr" className="font-mono break-all">
                    {destination}
                  </dd>
                </div>
                <div>
                  <dt>{t('amount')}</dt>
                  <dd dir="ltr">{formatUnits(quote.amount, 18)} USDT</dd>
                </div>
                <div>
                  <dt>{t('estimatedGas')}</dt>
                  <dd dir="ltr">{formatUnits(quote.gas * quote.gasPrice, 18)} BNB</dd>
                </div>
              </dl>
              <Button busy={busy} onClick={() => void send()}>
                {t('confirmTransfer')}
              </Button>
              <Button variant="plain" disabled={busy} onClick={() => setQuote(null)}>
                {t('back')}
              </Button>
            </>
          )}
        </>
      )}
    </section>
  );
}
