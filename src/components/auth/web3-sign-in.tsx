'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { TextField, CodeField } from '@/components/ui/field';
import { WalletPicker } from '@/components/wallet/wallet-picker';
import { proveWallet, type ProofStage } from '@/lib/auth/web3';
import { supabaseBrowser } from '@/lib/supabase/browser';
import type { WalletConnection } from '@/lib/wallet/web3';
import type { Locale } from '@/i18n/routing';
import { AuthRetry, useAuthTimeout } from './auth-timeout';
import { useCaptcha } from './turnstile';
import { verifyAppCode } from './verify-app-code';

type Step = 'wallet' | 'email' | 'otp' | 'totp' | 'link';
type Problem =
  'authError' | 'banned' | 'proofTimeout' | 'proofError' | 'human' | 'reauth' | 'collision';

export function Web3SignIn({
  locale,
  projectId,
  siteKey,
  mode,
  onDone,
  onBack,
}: {
  locale: Locale;
  projectId: string;
  siteKey: string;
  mode: 'sign-in' | 'sign-up';
  onDone: () => Promise<void>;
  onBack: () => void;
}) {
  const t = useTranslations('web3');
  const [wallet, setWallet] = useState<WalletConnection | null>(null);
  const [step, setStep] = useState<Step>('wallet');
  const [email, setEmail] = useState('');
  const [oldWallet, setOldWallet] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Problem | null>(null);
  const [phase, setPhase] = useState<ProofStage | null>(null);
  const attempt = useRef<AbortController | null>(null);
  const timedOut = useAuthTimeout(busy);
  const captcha = useCaptcha(
    siteKey,
    locale,
    phase || busy
      ? null
      : step === 'wallet'
        ? 'web3-login'
        : step === 'email'
          ? 'web3-email'
          : null,
  );

  useEffect(() => {
    if (!wallet) return;
    const resume = () => {
      if (!document.hidden) wallet.resume?.();
    };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('pageshow', resume);
    return () => {
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('pageshow', resume);
      attempt.current?.abort();
      void wallet.disconnect?.().catch(() => {});
    };
  }, [wallet]);

  async function submit(action: () => Promise<void>) {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch {
      setError('authError');
    } finally {
      setBusy(false);
    }
  }

  function cancel() {
    attempt.current?.abort();
    attempt.current = null;
    setPhase(null);
    setError(null);
    if (step === 'wallet') setWallet(null);
  }

  async function prove(connected: WalletConnection) {
    if (attempt.current || busy) return;
    const purpose = step === 'link' ? 'link' : 'login';
    const token = purpose === 'login' ? captcha.take() : undefined;
    if (purpose === 'login' && !token) return;
    const current = new AbortController();
    attempt.current = current;
    setError(null);
    try {
      const result = await proveWallet(connected, purpose, token, {
        signal: current.signal,
        progress: setPhase,
      });
      if (current.signal.aborted) return;
      if (
        (purpose === 'login' && result === 'signedIn') ||
        (purpose === 'link' && result === 'linked')
      ) {
        setPhase('session');
        await submit(onDone);
      } else if (purpose === 'login' && result === 'unlinked') setStep('email');
      else if (result === 'human' || result === 'reauth' || result === 'collision')
        setError(result);
      else setError(result === 'expired' ? 'proofTimeout' : 'proofError');
    } catch (cause) {
      if (!current.signal.aborted)
        setError(
          cause instanceof DOMException && cause.name === 'TimeoutError'
            ? 'proofTimeout'
            : 'proofError',
        );
    } finally {
      if (attempt.current === current) {
        setPhase(null);
        attempt.current = null;
      }
    }
  }

  async function sendEmail() {
    if (!email.trim()) return;
    const captchaToken = captcha.take();
    if (!captchaToken) return;
    const { error } = await supabaseBrowser().auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: mode === 'sign-up', captchaToken },
    });
    if (error)
      setError(
        error.code === 'user_banned'
          ? 'banned'
          : /captcha/.test(error.code ?? '')
            ? 'human'
            : 'authError',
      );
    else {
      setCode('');
      setStep('otp');
    }
  }
  async function prepareLink() {
    const { data, error } = await supabaseBrowser().rpc('get_my_web3_wallet');
    if (error) throw error;
    setOldWallet(data?.[0]?.address ?? null);
    setStep('link');
  }
  async function confirmEmail() {
    const supabase = supabaseBrowser();
    const { error } = await supabase.auth.verifyOtp({
      email: email.trim(),
      token: code,
      type: 'email',
    });
    if (error?.code === 'user_banned') {
      setError('banned');
      return;
    }
    if (error) throw error;
    const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (!data) throw new Error('assuranceUnavailable');
    setCode('');
    if (data.nextLevel === 'aal2' && data.currentLevel !== 'aal2') setStep('totp');
    else await prepareLink();
  }
  async function confirmTotp() {
    if ((await verifyAppCode(supabaseBrowser(), code)) !== 'ok') setError('authError');
    else {
      setCode('');
      await prepareLink();
    }
  }

  if (timedOut) return <AuthRetry />;
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold">{t('signIn')}</h2>
      {error && <Notice kind="error" title={t(error)} />}
      {phase ? (
        <>
          <p role="status">{t(phase)}</p>
          {phase === 'signing' && wallet?.walletConnect && (
            <div className="flex flex-col gap-2">
              {(['trust://', 'metamask://'] as const).map((href) => (
                <a key={href} className="min-h-11 text-center underline" href={href}>
                  {t('openForSignature', {
                    name: href === 'trust://' ? 'Trust Wallet' : 'MetaMask',
                  })}
                </a>
              ))}
            </div>
          )}
          {(phase === 'signing' || phase === 'challenge') && (
            <Button variant="plain" onClick={cancel}>
              {t('cancelProof')}
            </Button>
          )}
        </>
      ) : (
        step === 'wallet' && (
          <>
            <p className="text-muted-foreground">{t('signMessage')}</p>
            {captcha.widget}
            {!wallet ? (
              <WalletPicker
                projectId={projectId}
                disabled={busy}
                signOnly
                onConnectingChange={(active) => {
                  if (active) setError(null);
                }}
                onConnect={setWallet}
                onError={() => setError('authError')}
              />
            ) : (
              <>
                <p role="status">{t('connectedSign')}</p>
                <bdi dir="ltr" className="break-all">
                  {wallet.address}
                </bdi>
                <Button disabled={!captcha.ready || busy} onClick={() => void prove(wallet)}>
                  {t('requestProof')}
                </Button>
                <Button variant="plain" onClick={cancel}>
                  {t('reconnect')}
                </Button>
              </>
            )}
            <Button variant="plain" onClick={onBack} disabled={busy}>
              {t('back')}
            </Button>
          </>
        )
      )}
      {step === 'email' && (
        <>
          <p>{t('verifyEmail')}</p>
          <TextField
            label={t('email')}
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          {captcha.widget}
          <Button
            busy={busy}
            disabled={!captcha.ready || !email.trim()}
            onClick={() => void submit(sendEmail)}
          >
            {t('sendCode')}
          </Button>
          <Button variant="plain" onClick={onBack} disabled={busy}>
            {t('back')}
          </Button>
        </>
      )}
      {(step === 'otp' || step === 'totp') && (
        <>
          <CodeField
            label={step === 'otp' ? t('emailCode') : t('appCode')}
            inputMode="numeric"
            maxLength={6}
            required
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
          />
          <Button
            busy={busy}
            disabled={code.length !== 6}
            onClick={() => void submit(step === 'otp' ? confirmEmail : confirmTotp)}
          >
            {t('verify')}
          </Button>
          {step === 'otp' && (
            <Button
              variant="plain"
              disabled={busy}
              onClick={() => {
                setError(null);
                setStep('email');
              }}
            >
              {t('back')}
            </Button>
          )}
        </>
      )}
      {step === 'link' && !phase && wallet && (
        <>
          <p>{t('confirmLink')}</p>
          {oldWallet && oldWallet.toLowerCase() !== wallet.address.toLowerCase() && (
            <>
              <p>{t('changeInfo')}</p>
              <bdi dir="ltr" className="break-all text-muted-foreground">
                {oldWallet}
              </bdi>
            </>
          )}
          <bdi dir="ltr" className="break-all">
            {wallet.address}
          </bdi>
          <Button disabled={busy} onClick={() => void prove(wallet)}>
            {t('link')}
          </Button>
          <Button variant="plain" busy={busy} onClick={() => void submit(onDone)}>
            {t('continueEmail')}
          </Button>
        </>
      )}
    </section>
  );
}
