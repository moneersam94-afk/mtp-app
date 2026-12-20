'use client';

import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { useTranslations } from 'next-intl';
import { useReady } from '@/lib/use-ready';
import { Button } from '@/components/ui/button';
import {
  connectWallet,
  connectWalletConnect,
  discoverWallets,
  type WalletConnection,
} from '@/lib/wallet/web3';

export function WalletPicker({
  projectId,
  disabled,
  onConnect,
  onError,
}: {
  projectId: string;
  disabled: boolean;
  onConnect: (wallet: WalletConnection) => void | Promise<void>;
  onError: () => void;
}) {
  const t = useTranslations('web3');
  const ready = useReady();
  const [wallets, setWallets] = useState<Parameters<Parameters<typeof discoverWallets>[0]>[0][]>(
    [],
  );
  const [busy, setBusy] = useState(false);
  const [pairing, setPairing] = useState<{ uri: string; qr: string } | null>(null);
  const attempt = useRef(0);
  useEffect(
    () => () => {
      attempt.current += 1;
    },
    [],
  );
  useEffect(
    () =>
      discoverWallets((wallet) => {
        if (!wallet?.info?.uuid || !wallet.provider?.request) return;
        setWallets((old) =>
          old.some((item) => item.info.uuid === wallet.info.uuid) ? old : [...old, wallet],
        );
      }),
    [],
  );
  async function pick(connect: (showUri: (uri: string) => void) => Promise<WalletConnection>) {
    if (busy || disabled) return;
    const current = ++attempt.current;
    setBusy(true);
    setPairing(null);
    try {
      const wallet = await connect((uri) => {
        if (current !== attempt.current) return;
        void QRCode.toDataURL(uri, { width: 220, margin: 2, errorCorrectionLevel: 'M' })
          .then((qr) => {
            if (current === attempt.current) setPairing({ uri, qr });
          })
          .catch(onError);
      });
      if (current !== attempt.current) {
        await wallet.disconnect?.();
        return;
      }
      setPairing(null);
      await onConnect(wallet);
    } catch {
      if (current === attempt.current) onError();
    } finally {
      if (current === attempt.current) {
        setBusy(false);
        setPairing(null);
      }
    }
  }
  function cancelPairing() {
    attempt.current += 1;
    setPairing(null);
    setBusy(false);
  }
  return (
    <div className="flex flex-col gap-2">
      {wallets.map((wallet) => (
        <Button
          key={wallet.info.uuid}
          variant="secondary"
          busy={busy || disabled}
          onClick={() => void pick(() => connectWallet(wallet.provider))}
        >
          {wallet.info.name}
        </Button>
      ))}
      {wallets.length === 0 && ready && window.ethereum && (
        <Button
          variant="secondary"
          busy={busy || disabled}
          onClick={() => void pick(() => connectWallet(window.ethereum!))}
        >
          {t('browserWallet')}
        </Button>
      )}
      {projectId && (
        <Button
          variant="secondary"
          busy={busy || disabled}
          onClick={() => void pick((showUri) => connectWalletConnect(projectId, showUri))}
        >
          WalletConnect · MetaMask · Trust Wallet
        </Button>
      )}
      {pairing && (
        <div className="flex flex-col items-center gap-3 rounded-xl bg-muted p-4">
          {/* Generated from this single-use WalletConnect pairing URI. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={pairing.qr}
            width={220}
            height={220}
            alt={t('pairingQr')}
            className="rounded-md"
          />
          <p className="text-center text-sm">{t('pairingHelp')}</p>
          <a
            className="min-h-11 underline"
            href={'https://metamask.app.link/wc?uri=' + encodeURIComponent(pairing.uri)}
          >
            MetaMask
          </a>
          <a
            className="min-h-11 underline"
            href={'https://link.trustwallet.com/wc?uri=' + encodeURIComponent(pairing.uri)}
          >
            Trust Wallet
          </a>
          <Button
            variant="secondary"
            onClick={() => void navigator.clipboard.writeText(pairing.uri).catch(onError)}
          >
            {t('copyPairing')}
          </Button>
          <Button variant="plain" onClick={cancelPairing}>
            {t('back')}
          </Button>
        </div>
      )}
      {!projectId && (
        <p className="text-sm text-muted-foreground">{t('walletConnectUnavailable')}</p>
      )}
    </div>
  );
}
