'use client';

import type { AuthError } from '@supabase/supabase-js';
import { KeyRound, LockKeyhole, Mail, MailCheck, ShieldCheck, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';

import { settleReferral } from '@/app/[locale]/(auth)/sign-in/actions';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { CodeField, TextField } from '@/components/ui/field';
import type { Locale } from '@/i18n/routing';
import { passwordProblem, type PasswordProblem } from '@/lib/auth/password';
import {
  isPasskeyOrigin,
  passkeyError,
  signInWithPasskey,
  supportsPasskeys,
} from '@/lib/auth/passkeys';
import type { ReferralOutcome } from '@/lib/auth/referral';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { useReady } from '@/lib/use-ready';

import { Web3SignIn } from './web3-sign-in';
import { GoogleButton } from './google-button';
import { PasswordField } from './password-field';
import { Turnstile } from './turnstile';
import { verifyAppCode } from './verify-app-code';

/**
 * The steps of signing in and up (task 1.9e):
 * - password: email and password, the usual way in;
 * - email-code / forgot: the address only, for a sign-in code or a reset code;
 * - sign-up: email, a new password and the referral code; the email is then confirmed;
 * - code: the 6-digit code from the email (sign-in, confirmation or reset);
 * - new-password: after a reset code, the new password;
 * - second-factor: the authenticator app, when the account has one;
 * - referral-notice: an unknown or own referral code at sign-up.
 */
type Step =
  | 'password'
  | 'email-code'
  | 'forgot'
  | 'sign-up'
  | 'code'
  | 'new-password'
  | 'second-factor'
  | 'referral-notice';

/** What the emailed code is for, as Supabase Auth names it. */
type CodeKind = 'email' | 'signup' | 'recovery';

// Supabase Auth refuses a new code for the same address within this time (config.toml and
// the dashboard, see docs/AUTH_SETUP.md).
const RESEND_SECONDS = 60;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SIX_DIGITS = /^[0-9]{6}$/;

/** The time, read only in event handlers (after a code is sent). */
const clock = () => Date.now();

type ErrorKey =
  | 'wrongCode'
  | 'wrongAppCode'
  | 'wrongPassword'
  | 'passwordLocked'
  | 'notConfirmed'
  | 'weakPassword'
  | 'tooMany'
  | 'emailNotSent'
  | 'human'
  | 'google'
  | 'passkey'
  | 'passkeyCancelled'
  | 'generic';

const isTooMany = (error: AuthError) => error.status === 429 || /rate_limit/.test(error.code ?? '');
const isCaptcha = (error: AuthError) => /captcha/.test(`${error.code ?? ''} ${error.message}`);

export function SignInForm({
  locale,
  mode,
  next,
  initialStep,
  initialReferralCode,
  googleClientId,
  turnstileSiteKey,
  passkeyOrigins = [],
  web3 = false,
  projectId = '',
}: {
  locale: Locale;
  mode: 'sign-in' | 'sign-up';
  next: string;
  initialStep: 'start' | 'second-factor';
  initialReferralCode: string;
  googleClientId?: string;
  turnstileSiteKey: string;
  passkeyOrigins?: string[];
  web3?: boolean;
  projectId?: string;
}) {
  const t = useTranslations('auth');
  const w = useTranslations('web3');
  const [showWallet, setShowWallet] = useState(false);
  const [step, setStep] = useState<Step>(
    initialStep === 'second-factor' ? 'second-factor' : mode === 'sign-up' ? 'sign-up' : 'password',
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [referralCode, setReferralCode] = useState(initialReferralCode);
  const [code, setCode] = useState('');
  const [codeKind, setCodeKind] = useState<CodeKind>('email');
  // After a reset code, the authenticator app (if any) comes before the new password.
  const [resetting, setResetting] = useState(false);
  const [fieldError, setFieldError] = useState<'email' | 'code' | 'password' | null>(null);
  const [problem, setProblem] = useState<PasswordProblem | null>(null);
  const [error, setError] = useState<ErrorKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [outcome, setOutcome] = useState<ReferralOutcome | null>(null);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaRound, setCaptchaRound] = useState(0);
  const ready = useReady();

  useEffect(() => {
    if (resendAt <= now) return;
    const timer = setTimeout(() => setNow(Date.now()), 1000);
    return () => clearTimeout(timer);
  }, [resendAt, now]);
  const secondsLeft = Math.max(0, Math.ceil((resendAt - now) / 1000));

  const address = email.trim();
  const leave = () => window.location.assign(next);

  function go(to: Step) {
    setError(null);
    setFieldError(null);
    setProblem(null);
    setCode('');
    setStep(to);
  }

  /** The Turnstile answer for one request; a new one is fetched after it is used. */
  function takeCaptcha(): string | undefined {
    const token = captcha ?? undefined;
    setCaptcha(null);
    setCaptchaRound((round) => round + 1);
    return token;
  }

  function checkEmail(): boolean {
    if (EMAIL.test(address)) return true;
    setFieldError('email');
    return false;
  }

  /** After a first factor: settle the referrer, then the app code. */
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

  function codeSent(kind: CodeKind, sentAt: number) {
    setNow(sentAt);
    setResendAt(sentAt + RESEND_SECONDS * 1000);
    setCodeKind(kind);
    go('code');
  }

  async function signInWithPassword(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    if (!checkEmail()) return;
    if (!password) {
      setFieldError('password');
      return;
    }
    setFieldError(null);
    setBusy(true);
    const supabase = supabaseBrowser();
    const { data: open } = await supabase.rpc('password_sign_in_open', { p_email: address });
    if (open === false) {
      setBusy(false);
      go('email-code');
      setError('passwordLocked');
      return;
    }
    const captchaToken = takeCaptcha();
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: address,
      password,
      options: { ...(captchaToken && { captchaToken }) },
    });
    if (signInError) {
      setBusy(false);
      if (isTooMany(signInError)) setError('tooMany');
      else if (isCaptcha(signInError)) setError('human');
      else if (signInError.code === 'email_not_confirmed') setError('notConfirmed');
      else if (signInError.code === 'invalid_credentials' || signInError.status === 400) {
        const { data: more } = await supabase.rpc('note_password_failure', { p_email: address });
        if (more === false) {
          go('email-code');
          setError('passwordLocked');
        } else setError('wrongPassword');
      } else setError('generic');
      return;
    }
    setPassword('');
    await afterFirstFactor().catch(() => setError('generic'));
    setBusy(false);
  }

  async function signUp(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    if (!checkEmail()) return;
    setFieldError(null);
    const found = passwordProblem(password, address);
    setProblem(found);
    if (found) return;
    setBusy(true);
    const captchaToken = takeCaptcha();
    const { error: signUpError } = await supabaseBrowser().auth.signUp({
      email: address,
      password,
      options: { ...(captchaToken && { captchaToken }) },
    });
    setBusy(false);
    if (signUpError) {
      if (isTooMany(signUpError)) setError('tooMany');
      else if (isCaptcha(signUpError)) setError('human');
      else if (signUpError.code === 'weak_password') setError('weakPassword');
      else setError('emailNotSent');
      return;
    }
    setPassword('');
    codeSent('signup', clock());
  }

  /** Sends a sign-in code (never creates an account) or a reset code. */
  async function sendCode(kind: 'email' | 'recovery' | 'signup', event?: FormEvent) {
    event?.preventDefault();
    setError(null);
    if (!checkEmail()) return;
    setFieldError(null);
    setBusy(true);
    const captchaToken = takeCaptcha();
    const auth = supabaseBrowser().auth;
    const options = { ...(captchaToken && { captchaToken }) };
    const { error: sendError } =
      kind === 'recovery'
        ? await auth.resetPasswordForEmail(address, options)
        : kind === 'signup'
          ? await auth.resend({ type: 'signup', email: address, options })
          : await auth.signInWithOtp({
              email: address,
              options: { ...options, shouldCreateUser: false },
            });
    setBusy(false);
    // An address without an account looks the same as one with: nobody learns who has one.
    if (
      sendError &&
      !['otp_disabled', 'signup_disabled', 'user_not_found'].includes(sendError.code ?? '')
    ) {
      setError(isTooMany(sendError) ? 'tooMany' : isCaptcha(sendError) ? 'human' : 'emailNotSent');
      return;
    }
    codeSent(kind, clock());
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
    const supabase = supabaseBrowser();
    const { error: verifyError } = await supabase.auth.verifyOtp({
      email: address,
      token: code,
      type: codeKind,
    });
    if (verifyError) {
      setBusy(false);
      setError(isTooMany(verifyError) ? 'tooMany' : 'wrongCode');
      return;
    }
    if (codeKind === 'recovery') {
      setResetting(true);
      const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      setBusy(false);
      go(
        data?.nextLevel === 'aal2' && data.currentLevel !== 'aal2'
          ? 'second-factor'
          : 'new-password',
      );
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
    setBusy(false);
    if (resetting) go('new-password');
    else if (outcome === 'invalid' || outcome === 'self') setStep('referral-notice');
    else leave();
  }

  async function saveNewPassword(event: FormEvent) {
    event.preventDefault();
    setError(null);
    const found = passwordProblem(password, address);
    setProblem(found);
    if (found) return;
    setBusy(true);
    const auth = supabaseBrowser().auth;
    const { error: updateError } = await auth.updateUser({ password });
    if (updateError) {
      setBusy(false);
      setError(updateError.code === 'weak_password' ? 'weakPassword' : 'generic');
      return;
    }
    // Whoever reset the password may not be the only one who knew the old one.
    await auth.signOut({ scope: 'others' });
    leave();
  }

  async function signInWithGoogle(credential: string, nonce: string) {
    if (busy) return;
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

  async function signInWithDevice() {
    if (busy || !sendable) return;
    setError(null);
    setBusy(true);
    const token = takeCaptcha();
    try {
      const { data, error } = await signInWithPasskey(supabaseBrowser(), token);
      if (error || !data?.session) {
        const problem = error && passkeyError(error);
        setError(
          problem === 'cancelled'
            ? 'passkeyCancelled'
            : problem === 'tooMany'
              ? 'tooMany'
              : problem === 'human'
                ? 'human'
                : 'passkey',
        );
        return;
      }
      setPassword('');
      await afterFirstFactor();
    } catch {
      setError('passkey');
    } finally {
      setBusy(false);
    }
  }

  const errorNotice = error && <Notice kind="error" title={t(`errors.${error}`)} />;
  const human = (action: string) => (
    <Turnstile
      siteKey={turnstileSiteKey}
      action={action}
      locale={locale}
      round={captchaRound}
      onToken={setCaptcha}
    />
  );
  // The send buttons wait for the page to run and for Turnstile's answer.
  const sendable = ready && captcha !== null;
  const sendButton = (label: string) => (
    <Button type={ready ? 'submit' : 'button'} busy={busy || !sendable}>
      {label}
    </Button>
  );
  const emailField = (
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
  );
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
  const heading = (Icon: LucideIcon, title: string, text?: ReactNode) => (
    <div className="flex flex-col items-center gap-2 text-center">
      <span
        aria-hidden="true"
        className="inline-flex size-12 items-center justify-center rounded-full bg-muted text-primary"
      >
        <Icon strokeWidth={1.75} className="size-6" />
      </span>
      <h2 className="text-lg font-semibold">{title}</h2>
      {text && <p className="text-muted-foreground">{text}</p>}
    </div>
  );
  const walletButton = web3 && (
    <Button variant="secondary" disabled={busy} onClick={() => setShowWallet(true)}>
      {w('signIn')}
    </Button>
  );
  const google = googleClientId && (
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
  );

  if (showWallet && (step === 'sign-up' || step === 'password')) {
    return (
      <Web3SignIn
        locale={locale}
        projectId={projectId}
        siteKey={turnstileSiteKey}
        mode={mode}
        onDone={async () => {
          setShowWallet(false);
          await afterFirstFactor();
        }}
        onBack={() => setShowWallet(false)}
      />
    );
  }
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
        {heading(ShieldCheck, t('signIn.secondFactorTitle'), t('signIn.secondFactorText'))}
        {codeField}
        {errorNotice}
        <Button type="submit" busy={busy}>
          {t('signIn.verify')}
        </Button>
      </form>
    );
  }

  if (step === 'new-password') {
    return (
      <form className="flex flex-col gap-4" onSubmit={saveNewPassword} noValidate>
        {heading(KeyRound, t('reset.newTitle'), t('reset.newText'))}
        <PasswordField
          label={t('password.new')}
          name="new-password"
          kind="new"
          value={password}
          onChange={setPassword}
          problem={problem}
        />
        {errorNotice}
        <Button type="submit" busy={busy}>
          {t('reset.save')}
        </Button>
      </form>
    );
  }

  if (step === 'code') {
    const resend = codeKind === 'email' ? 'email' : codeKind;
    return (
      <form className="flex flex-col gap-4" onSubmit={verifyEmailCode} noValidate>
        {heading(MailCheck, t(`codeTitles.${codeKind}`), t('signIn.codeSent', { email: address }))}
        {codeKind === 'signup' && (
          <p className="text-muted-foreground">{t('signUp.alreadyHint')}</p>
        )}
        {codeField}
        {errorNotice}
        {human(`resend-${codeKind}`)}
        <Button type="submit" busy={busy}>
          {t('signIn.verify')}
        </Button>
        <Button
          variant="secondary"
          onClick={() => void sendCode(resend)}
          busy={secondsLeft === 0 && !sendable}
          aria-disabled={secondsLeft > 0 || undefined}
          {...(secondsLeft > 0 && { onClick: (event) => event.preventDefault() })}
        >
          {secondsLeft > 0 ? t('signIn.resendIn', { seconds: secondsLeft }) : t('signIn.resend')}
        </Button>
        <Button variant="plain" onClick={() => go(mode === 'sign-up' ? 'sign-up' : 'password')}>
          {t('signIn.changeEmail')}
        </Button>
      </form>
    );
  }

  if (step === 'email-code' || step === 'forgot') {
    const kind = step === 'forgot' ? 'recovery' : 'email';
    return (
      <div className="flex flex-col gap-6">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => void sendCode(kind, event)}
          noValidate
        >
          {step === 'forgot'
            ? heading(LockKeyhole, t('reset.title'), t('reset.intro'))
            : heading(Mail, t('emailCode.title'), t('emailCode.intro'))}
          {emailField}
          {errorNotice}
          {human(step === 'forgot' ? 'reset' : 'email-code')}
          {sendButton(t('signIn.sendCode'))}
        </form>
        <Button variant="plain" onClick={() => go('password')}>
          {t('emailCode.back')}
        </Button>
      </div>
    );
  }

  if (step === 'sign-up') {
    return (
      <div className="flex flex-col gap-6">
        <form className="flex flex-col gap-4" onSubmit={signUp} noValidate>
          {emailField}
          <PasswordField
            label={t('password.label')}
            name="password"
            kind="new"
            value={password}
            onChange={setPassword}
            problem={problem}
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
          {human('sign-up')}
          {sendButton(t('signUp.submit'))}
        </form>
        {walletButton}
        {google}
      </div>
    );
  }

  // The password, the usual way in.
  return (
    <div className="flex flex-col gap-6">
      <form className="flex flex-col gap-4" onSubmit={signInWithPassword} noValidate>
        {emailField}
        <PasswordField
          label={t('password.label')}
          name="password"
          kind="current"
          value={password}
          onChange={setPassword}
          error={fieldError === 'password' ? t('password.missing') : null}
        />
        {errorNotice}
        {error === 'notConfirmed' && (
          <Button
            variant="secondary"
            onClick={() => void sendCode('signup')}
            busy={busy || !sendable}
          >
            {t('signUp.confirmAgain')}
          </Button>
        )}
        {human('password')}
        {sendButton(t('signIn.submit'))}
        {ready && isPasskeyOrigin(passkeyOrigins) && supportsPasskeys() && (
          <Button
            variant="secondary"
            busy={busy || !sendable}
            onClick={() => void signInWithDevice()}
          >
            <KeyRound aria-hidden="true" className="size-5" />
            {t('passkeys.signIn')}
          </Button>
        )}
        <div className="flex flex-col items-center">
          <Button variant="plain" disabled={busy} onClick={() => go('forgot')}>
            {t('signIn.forgot')}
          </Button>
          <Button variant="plain" disabled={busy} onClick={() => go('email-code')}>
            {t('signIn.useCode')}
          </Button>
        </div>
      </form>
      {walletButton}
      {google}
    </div>
  );
}
