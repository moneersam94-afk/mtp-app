'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useReady } from '@/lib/use-ready';
import { authMark } from '@/lib/auth/timing';
import { Button } from '@/components/ui/button';
import {
  connectWallet,
  connectWalletConnect,
  discoverWallets,
  type WalletConnection,
} from '@/lib/wallet/web3';

const clock = () => Date.now();
const INIT_TIMEOUT_MS = 30_000;
const PAIRING_TIMEOUT_MS = 120_000;
type Attempt = {
  controller: AbortController;
  deadline: number;
  timer?: ReturnType<typeof setTimeout>;
};

export function WalletPicker({
  projectId,
  disabled,
  signOnly = false,
  onConnect,
  onConnectingChange,
  onError,
}: {
  projectId: string;
  disabled: boolean;
  signOnly?: boolean;
  onConnect: (wallet: WalletConnection) => void | Promise<void>;
  onConnectingChange?: (connecting: boolean) => void;
  onError: () => void;
}) {
  const t = useTranslations('web3');
  const ready = useReady();
  const [wallets, setWallets] = useState<Parameters<Parameters<typeof discoverWallets>[0]>[0][]>(
    [],
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [pairing, setPairing] = useState<{ uri: string; qr?: string } | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const attempt = useRef<Attempt | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (attempt.current) {
        clearTimeout(attempt.current.timer);
        attempt.current.controller.abort();
      }
      attempt.current = null;
    };
  }, []);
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

  function endConnection(current: Attempt) {
    clearTimeout(current.timer);
    attempt.current = null;
    setPairing(null);
    setConnecting(false);
    onConnectingChange?.(false);
  }

  function cancelPairing(timeout = false) {
    const current = attempt.current;
    if (!current) return;
    current.controller.abort();
    endConnection(current);
    setSelected(null);
    setTimedOut(timeout);
    authMark(timeout ? 'walletconnect.timeout' : 'walletconnect.cancel');
  }

  async function pick(
    key: string,
    connect: (showUri: (uri: string) => void, signal: AbortSignal) => Promise<WalletConnection>,
  ) {
    if (selected || disabled || attempt.current) return;
    const current: Attempt = {
      controller: new AbortController(),
      deadline: clock() + INIT_TIMEOUT_MS,
    };
    attempt.current = current;
    setSelected(key);
    setTimedOut(false);
    setPairing(null);
    setConnecting(true);
    onConnectingChange?.(true);
    current.timer = setTimeout(() => cancelPairing(true), INIT_TIMEOUT_MS);
    authMark('wallet.connect.selected');
    try {
      const wallet = await connect((uri) => {
        if (attempt.current !== current) return;
        if (clock() >= current.deadline) return cancelPairing(true);
        clearTimeout(current.timer);
        current.deadline = clock() + PAIRING_TIMEOUT_MS;
        current.timer = setTimeout(() => cancelPairing(true), PAIRING_TIMEOUT_MS);
        // The mobile deep links must be usable even before QR generation finishes.
        setPairing({ uri });
        void import('qrcode')
          .then(({ default: QRCode }) =>
            QRCode.toDataURL(uri, { width: 220, margin: 2, errorCorrectionLevel: 'M' }),
          )
          .then((qr) => {
            if (attempt.current === current) setPairing({ uri, qr });
          })
          .catch(() => {});
      }, current.controller.signal);
      if (attempt.current === current && clock() >= current.deadline) cancelPairing(true);
      if (attempt.current !== current) {
        await wallet.disconnect?.().catch(() => {});
        return;
      }
      endConnection(current);
      try {
        await onConnect(wallet);
      } finally {
        if (mounted.current) setSelected(null);
      }
    } catch {
      if (attempt.current === current) {
        endConnection(current);
        setSelected(null);
        onError();
      } else if (!current.controller.signal.aborted && mounted.current) {
        onError();
      }
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {wallets.map((wallet) => (
        <Button
          key={wallet.info.uuid}
          variant="secondary"
          busy={connecting && selected === wallet.info.uuid && !pairing}
          disabled={disabled || selected !== null}
          onClick={() => void pick(wallet.info.uuid, () => connectWallet(wallet.provider))}
        >
          {wallet.info.name}
        </Button>
      ))}
      {wallets.length === 0 && ready && window.ethereum && (
        <Button
          variant="secondary"
          busy={connecting && selected === 'browser' && !pairing}
          disabled={disabled || selected !== null}
          onClick={() => void pick('browser', () => connectWallet(window.ethereum!))}
        >
          {t('browserWallet')}
        </Button>
      )}
      {projectId && (
        <Button
          variant="secondary"
          busy={connecting && selected === 'walletconnect' && !pairing}
          disabled={disabled || selected !== null}
          onClick={() =>
            void pick('walletconnect', (showUri, signal) =>
              connectWalletConnect(projectId, showUri, { signOnly, signal }),
            )
          }
        >
          WalletConnect · MetaMask · Trust Wallet
        </Button>
      )}
      {timedOut && (
        <p role="alert" className="text-sm text-muted-foreground">
          {t('pairingTimedOut')}
        </p>
      )}
      {connecting && !pairing && (
        <p role="status" className="text-sm text-muted-foreground">
          {t('connectingWallet')}
        </p>
      )}
      {pairing && (
        <div className="flex flex-col items-center gap-3 rounded-xl bg-muted p-4">
          <p role="status" className="text-center text-sm">
            {t('approvePairing')}
          </p>
          <a
            className="min-h-11 underline"
            href={'https://link.trustwallet.com/wc?uri=' + encodeURIComponent(pairing.uri)}
            referrerPolicy="no-referrer"
          >
            Trust Wallet
          </a>
          <a
            className="min-h-11 underline"
            href={'https://metamask.app.link/wc?uri=' + encodeURIComponent(pairing.uri)}
            referrerPolicy="no-referrer"
          >
            MetaMask
          </a>
          {pairing.qr && (
            <>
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
            </>
          )}
          <Button
            variant="secondary"
            onClick={() => void navigator.clipboard.writeText(pairing.uri).catch(onError)}
          >
            {t('copyPairing')}
          </Button>
        </div>
      )}
      {connecting && (
        <Button variant="plain" onClick={() => cancelPairing()}>
          {t('cancelPairing')}
        </Button>
      )}
      {!projectId && (
        <p className="text-sm text-muted-foreground">{t('walletConnectUnavailable')}</p>
      )}
    </div>
  );
}
