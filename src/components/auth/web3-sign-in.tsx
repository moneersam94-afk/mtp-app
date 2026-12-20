'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { TextField, CodeField } from '@/components/ui/field';
import { WalletPicker } from '@/components/wallet/wallet-picker';
import { proveWallet } from '@/lib/auth/web3';
import { supabaseBrowser } from '@/lib/supabase/browser';
import type { WalletConnection } from '@/lib/wallet/web3';
import type { Locale } from '@/i18n/routing';
import { Turnstile } from './turnstile';
import { verifyAppCode } from './verify-app-code';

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
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [step, setStep] = useState<'wallet' | 'email' | 'otp' | 'totp' | 'link'>('wallet');
  const [email, setEmail] = useState('');
  const [oldWallet, setOldWallet] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  function takeCaptcha() {
    const token = captcha ?? undefined;
    setCaptcha(null);
    setRound((value) => value + 1);
    return token;
  }
  async function connect(connected: WalletConnection) {
    setError(false);
    setBusy(true);
    try {
      const result = await proveWallet(connected, 'login', takeCaptcha());
      if (result === 'signedIn') await onDone();
      else if (result === 'unlinked') {
        setWallet(connected);
        setStep('email');
      } else setError(true);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  async function sendEmail() {
    if (!captcha || !email.trim()) return;
    setError(false);
    setBusy(true);
    try {
      const captchaToken = takeCaptcha();
      const { error } = await supabaseBrowser().auth.signInWithOtp({
        email: email.trim(),
        options: { shouldCreateUser: mode === 'sign-up', ...(captchaToken && { captchaToken }) },
      });
      if (error) setError(true);
      else {
        setCode('');
        setStep('otp');
      }
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  async function prepareLink() {
    const { data, error } = await supabaseBrowser().rpc('get_my_web3_wallet');
    if (error) throw error;
    setOldWallet(data?.[0]?.address ?? null);
    setStep('link');
  }
  async function confirmEmail() {
    setError(false);
    setBusy(true);
    try {
      const supabase = supabaseBrowser();
      const { error } = await supabase.auth.verifyOtp({
        email: email.trim(),
        token: code,
        type: 'email',
      });
      if (error) {
        setError(true);
        return;
      }
      const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      setCode('');
      if (data?.nextLevel === 'aal2' && data.currentLevel !== 'aal2') setStep('totp');
      else await prepareLink();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  async function confirmTotp() {
    setError(false);
    setBusy(true);
    try {
      if ((await verifyAppCode(supabaseBrowser(), code)) !== 'ok') setError(true);
      else {
        setCode('');
        await prepareLink();
      }
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  async function link() {
    if (!wallet) return;
    setError(false);
    setBusy(true);
    try {
      if ((await proveWallet(wallet, 'link')) === 'linked') await onDone();
      else setError(true);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold">{t('signIn')}</h2>
      {error && <Notice kind="error" title={t('authError')} />}
      {step === 'wallet' && (
        <>
          <p className="text-muted-foreground">{t('signMessage')}</p>
          <Turnstile
            siteKey={siteKey}
            locale={locale}
            action="web3-login"
            round={round}
            onToken={setCaptcha}
          />
          <WalletPicker
            projectId={projectId}
            disabled={busy || !captcha}
            onConnect={connect}
            onError={() => setError(true)}
          />
          <Button variant="plain" onClick={onBack} disabled={busy}>
            {t('back')}
          </Button>
        </>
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
          <Turnstile
            siteKey={siteKey}
            locale={locale}
            action="web3-email"
            round={round}
            onToken={setCaptcha}
          />
          <Button busy={busy || !captcha} onClick={() => void sendEmail()}>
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
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
          />
          <Button
            busy={busy}
            disabled={code.length !== 6}
            onClick={() => void (step === 'otp' ? confirmEmail() : confirmTotp())}
          >
            {t('verify')}
          </Button>
        </>
      )}
      {step === 'link' && (
        <>
          <p>{t('confirmLink')}</p>
          {oldWallet && oldWallet.toLowerCase() !== wallet?.address.toLowerCase() && (
            <>
              <p>{t('changeInfo')}</p>
              <bdi dir="ltr" className="break-all text-muted-foreground">
                {oldWallet}
              </bdi>
            </>
          )}
          <bdi dir="ltr" className="break-all">
            {wallet?.address}
          </bdi>
          <Button busy={busy} onClick={() => void link()}>
            {t('link')}
          </Button>
          <Button variant="plain" disabled={busy} onClick={() => void onDone()}>
            {t('continueEmail')}
          </Button>
        </>
      )}
    </section>
  );
}
