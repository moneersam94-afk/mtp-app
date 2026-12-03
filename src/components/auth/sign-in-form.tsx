'use client';

import type { AuthError } from '@supabase/supabase-js';
import { useTranslations } from 'next-intl';
import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';

import { settleReferral } from '@/app/[locale]/(auth)/sign-in/actions';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { CodeField, TextField } from '@/components/ui/field';
import type { Locale } from '@/i18n/routing';
import type { ReferralOutcome } from '@/lib/auth/referral';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { GoogleButton } from './google-button';
import { verifyAppCode } from './verify-app-code';

type Step = 'email' | 'code' | 'second-factor' | 'referral-notice';

// Supabase Auth refuses a new code for the same address within this time (config.toml and
// the dashboard, see docs/AUTH_SETUP.md).
const RESEND_SECONDS = 60;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SIX_DIGITS = /^[0-9]{6}$/;

const noSubscription = () => () => {};

/**
 * False in the HTML from the server, true once the page runs. Until then the send button
 * cannot submit: the browser would send the form by itself, with the email in the address.
 */
function useReady(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}

type ErrorKey = 'wrongCode' | 'wrongAppCode' | 'tooMany' | 'emailNotSent' | 'google' | 'generic';

const isTooMany = (error: AuthError) => error.status === 429 || /rate_limit/.test(error.code ?? '');

export function SignInForm({
  locale,
  next,
  initialStep,
  initialReferralCode,
  googleClientId,
}: {
  locale: Locale;
  next: string;
  initialStep: 'email' | 'second-factor';
  initialReferralCode: string;
  googleClientId?: string;
}) {
  const t = useTranslations('auth');
  const [step, setStep] = useState<Step>(initialStep);
  const [email, setEmail] = useState('');
  const [referralCode, setReferralCode] = useState(initialReferralCode);
  const [code, setCode] = useState('');
  const [fieldError, setFieldError] = useState<'email' | 'code' | null>(null);
  const [error, setError] = useState<ErrorKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [outcome, setOutcome] = useState<ReferralOutcome | null>(null);
  const ready = useReady();

  useEffect(() => {
    if (resendAt <= now) return;
    const timer = setTimeout(() => setNow(Date.now()), 1000);
    return () => clearTimeout(timer);
  }, [resendAt, now]);
  const secondsLeft = Math.max(0, Math.ceil((resendAt - now) / 1000));

  const leave = () => window.location.assign(next);

  /** After the email code or Google: settle the referrer, then the authenticator app. */
  async function afterFirstFactor() {
    const settled = await settleReferral(referralCode);
    const supabase = supabaseBrowser();
    const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    // On an error the question stays open and is settled at the next sign-in.
    setOutcome(settled === 'error' ? null : settled);
    setCode('');
    if (data?.nextLevel === 'aal2' && data.currentLevel !== 'aal2') setStep('second-factor');
    else if (settled === 'invalid' || settled === 'self') setStep('referral-notice');
    else leave();
  }

  async function sendCode(event?: FormEvent) {
    event?.preventDefault();
    setError(null);
    if (!EMAIL.test(email.trim())) {
      setFieldError('email');
      return;
    }
    setFieldError(null);
    setBusy(true);
    const { error: sendError } = await supabaseBrowser().auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: true },
    });
    setBusy(false);
    if (sendError) {
      setError(isTooMany(sendError) ? 'tooMany' : 'emailNotSent');
      return;
    }
    const sentAt = Date.now();
    setNow(sentAt);
    setResendAt(sentAt + RESEND_SECONDS * 1000);
    setCode('');
    setStep('code');
  }

  async function verifyEmailCode(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!SIX_DIGITS.test(code)) {
      setFieldError('code');
      return;
    }
    setFieldError(null);
    setBusy(true);
    const { error: verifyError } = await supabaseBrowser().auth.verifyOtp({
      email: email.trim(),
      token: code,
      type: 'email',
    });
    if (verifyError) {
      setBusy(false);
      setError(isTooMany(verifyError) ? 'tooMany' : 'wrongCode');
      return;
    }
    await afterFirstFactor().catch(() => setError('generic'));
    setBusy(false);
  }

  async function verifySecondFactor(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!SIX_DIGITS.test(code)) {
      setFieldError('code');
      return;
    }
    setFieldError(null);
    setBusy(true);
    const result = await verifyAppCode(supabaseBrowser(), code);
    if (result !== 'ok') {
      setBusy(false);
      setError(result === 'too-many' ? 'tooMany' : 'wrongAppCode');
      return;
    }
    if (outcome === 'invalid' || outcome === 'self') {
      setBusy(false);
      setStep('referral-notice');
    } else leave();
  }

  async function signInWithGoogle(credential: string, nonce: string) {
    setError(null);
    setBusy(true);
    const { error: googleError } = await supabaseBrowser().auth.signInWithIdToken({
      provider: 'google',
      token: credential,
      nonce,
    });
    if (googleError) {
      setBusy(false);
      setError(isTooMany(googleError) ? 'tooMany' : 'google');
      return;
    }
    await afterFirstFactor().catch(() => setError('generic'));
    setBusy(false);
  }

  const errorNotice = error && <Notice kind="error" title={t(`errors.${error}`)} />;
  const codeField = (
    <CodeField
      label={t('signIn.code')}
      name="code"
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={6}
      required
      value={code}
      onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
      {...(fieldError === 'code' && { error: t('signIn.codeError') })}
    />
  );

  if (step === 'referral-notice') {
    return (
      <div className="flex flex-col gap-4">
        <Notice
          kind="error"
          title={t(outcome === 'self' ? 'referral.selfTitle' : 'referral.invalidTitle')}
        >
          {t('referral.noReferrer')}
        </Notice>
        <Button onClick={leave}>{t('referral.continue')}</Button>
      </div>
    );
  }

  if (step === 'second-factor') {
    return (
      <form className="flex flex-col gap-4" onSubmit={verifySecondFactor} noValidate>
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-semibold">{t('signIn.secondFactorTitle')}</h2>
          <p className="text-muted-foreground">{t('signIn.secondFactorText')}</p>
        </div>
        {codeField}
        {errorNotice}
        <Button type="submit" busy={busy}>
          {t('signIn.verify')}
        </Button>
      </form>
    );
  }

  if (step === 'code') {
    return (
      <form className="flex flex-col gap-4" onSubmit={verifyEmailCode} noValidate>
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-semibold">{t('signIn.codeTitle')}</h2>
          <p className="text-muted-foreground">{t('signIn.codeSent', { email: email.trim() })}</p>
        </div>
        {codeField}
        {errorNotice}
        <Button type="submit" busy={busy}>
          {t('signIn.verify')}
        </Button>
        <Button
          variant="secondary"
          onClick={() => void sendCode()}
          aria-disabled={secondsLeft > 0 || undefined}
          {...(secondsLeft > 0 && { onClick: (event) => event.preventDefault() })}
        >
          {secondsLeft > 0 ? t('signIn.resendIn', { seconds: secondsLeft }) : t('signIn.resend')}
        </Button>
        <Button
          variant="plain"
          onClick={() => {
            setError(null);
            setStep('email');
          }}
        >
          {t('signIn.changeEmail')}
        </Button>
      </form>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <form className="flex flex-col gap-4" onSubmit={sendCode} noValidate>
        <TextField
          label={t('signIn.email')}
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          dir="ltr"
          className="rtl:text-right"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          {...(fieldError === 'email' && { error: t('signIn.emailError') })}
        />
        <CodeField
          label={t('signIn.referralCode')}
          hint={t('signIn.referralHint')}
          name="referral"
          autoCapitalize="characters"
          maxLength={8}
          value={referralCode}
          onChange={(event) => setReferralCode(event.target.value.toUpperCase())}
        />
        {errorNotice}
        <Button type={ready ? 'submit' : 'button'} busy={busy}>
          {t('signIn.sendCode')}
        </Button>
      </form>
      {googleClientId && (
        <>
          <p className="flex items-center gap-3 text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
            {t('signIn.or')}
          </p>
          <GoogleButton
            clientId={googleClientId}
            locale={locale}
            loadingText={t('signIn.googleLoading')}
            onCredential={(credential, nonce) => void signInWithGoogle(credential, nonce)}
          />
        </>
      )}
    </div>
  );
}
