'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatUnits, getAddress } from 'viem';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import { externalBalances, switchToBsc, type WalletConnection } from '@/lib/wallet/web3';
import { WalletPicker } from './wallet-picker';

export function ExternalWallet({
  address,
  projectId,
}: {
  address: string | null;
  projectId: string;
}) {
  const t = useTranslations('web3');
  const [balances, setBalances] = useState<{ usdt: bigint; bnb: bigint } | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'rpcError'>('loading');
  const [connection, setConnection] = useState<WalletConnection | null>(null);
  const [connectionError, setConnectionError] = useState(false);
  const refresh = useCallback(async () => {
    if (!address) return;
    setStatus('loading');
    try {
      setBalances(await externalBalances(getAddress(address)));
      setStatus('ready');
    } catch {
      setBalances(null);
      setStatus('rpcError');
    }
  }, [address]);
  useEffect(() => {
    const timer = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(timer);
  }, [refresh]);
  useEffect(() => {
    if (!connection) return;
    const disconnect = () => setConnection(null);
    connection.provider.on('accountsChanged', disconnect);
    connection.provider.on('chainChanged', disconnect);
    connection.provider.on('disconnect', disconnect);
    return () => {
      connection.provider.removeListener('accountsChanged', disconnect);
      connection.provider.removeListener('chainChanged', disconnect);
      connection.provider.removeListener('disconnect', disconnect);
    };
  }, [connection]);
  return (
    <section className="flex flex-col gap-3 rounded-2xl bg-card p-5">
      <h2 className="text-lg font-semibold">{t('linkedWallet')}</h2>
      {!address ? (
        <Link href="/account/settings/security#web3" className="underline">
          {t('link')}
        </Link>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">BNB Smart Chain (BEP20)</p>
          <bdi dir="ltr" className="font-mono text-sm break-all">
            {address}
          </bdi>
          {status === 'loading' && <p role="status">{t('loading')}</p>}
          {status === 'rpcError' && <Notice kind="error" title={t('rpcError')} />}
          {balances && (
            <dl className="grid grid-cols-2 gap-2">
              <div>
                <dt>USDT</dt>
                <dd dir="ltr" className="font-semibold break-all">
                  {formatUnits(balances.usdt, 18)}
                </dd>
              </div>
              <div>
                <dt>BNB</dt>
                <dd dir="ltr" className="font-semibold break-all">
                  {formatUnits(balances.bnb, 18)}
                </dd>
              </div>
            </dl>
          )}
          <Button variant="secondary" onClick={() => void refresh()}>
            {t('refresh')}
          </Button>
          <p role="status" className="text-sm text-muted-foreground">
            {t(connection ? 'connected' : 'disconnected')}
          </p>
          {connectionError && <Notice kind="error" title={t('wrongWalletOrNetwork')} />}
          {!connection && (
            <WalletPicker
              projectId={projectId}
              disabled={false}
              onError={() => setConnectionError(true)}
              onConnect={async (wallet) => {
                setConnectionError(false);
                if (wallet.address.toLowerCase() !== address.toLowerCase()) {
                  setConnectionError(true);
                  return;
                }
                try {
                  await switchToBsc(wallet);
                  setConnection(wallet);
                } catch {
                  setConnectionError(true);
                }
              }}
            />
          )}
        </>
      )}
    </section>
  );
}
