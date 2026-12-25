'use client';

import type { AuthError } from '@supabase/supabase-js';
import {
  Check,
  KeyRound,
  LockKeyhole,
  LogIn,
  Mail,
  MailCheck,
  Send,
  ShieldCheck,
  Fingerprint,
  Ticket,
  Wallet,
  UserPlus,
  type LucideIcon,
} from 'lucide-react';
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

import { authMark } from '@/lib/auth/timing';
import { AuthRetry, useAuthTimeout } from './auth-timeout';
import type { Web3SignIn } from './web3-sign-in';
import { GoogleButton } from './google-button';
import { PasswordField } from './password-field';
import { useCaptcha } from './turnstile';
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
// How long the check shows after a new account, before the code screen.
const CONFIRMED_MS = 700;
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
  | 'banned'
  | 'emailNotSent'
  | 'human'
  | 'google'
  | 'passkey'
  | 'passkeyCancelled'
  | 'generic';

const isTooMany = (error: AuthError) => error.status === 429 || /rate_limit/.test(error.code ?? '');
/** A suspended (frozen) account: Supabase Auth refuses it with this code on every method. */
const isBanned = (error: { code?: string | undefined }) => error.code === 'user_banned';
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
  serverMs,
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
  serverMs: number;
}) {
  const t = useTranslations('auth');
  const w = useTranslations('web3');
  const [WalletForm, setWalletForm] = useState<typeof Web3SignIn | null>(null);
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
  const [pending, setPending] = useState<
    'submit' | 'passkey' | 'google' | 'resend' | 'wallet' | null
  >(null);
  const busy = pending !== null;
  // The server said yes: the button shows a check while the next screen opens (task 1.13).
  const [confirmed, setConfirmed] = useState(false);
  const timedOut = useAuthTimeout(busy, pending === 'passkey' ? 120_000 : 35_000);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [outcome, setOutcome] = useState<ReferralOutcome | null>(null);
  const ready = useReady();
  const action =
    step === 'code'
      ? resendAt - now <= 5000
        ? 'resend-' + codeKind
        : null
      : step === 'forgot'
        ? 'reset'
        : step === 'password' || step === 'sign-up' || step === 'email-code'
          ? step
          : null;
  const captcha = useCaptcha(turnstileSiteKey, locale, busy || WalletForm ? null : action);

  useEffect(() => {
    performance.measure('auth:server-page', { start: 0, duration: serverMs });
    authMark('hydrated');
    function visibility() {
      authMark(document.hidden ? 'background' : 'foreground');
    }
    function shown(event: PageTransitionEvent) {
      // Back from the next page: the form is usable again.
      if (event.persisted) setConfirmed(false);
      authMark('pageshow');
    }
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pageshow', shown);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pageshow', shown);
    };
  }, [serverMs]);

  async function run(kind: NonNullable<typeof pending>, task: () => Promise<void>) {
    if (busy) return;
    setPending(kind);
    authMark(kind + '-start');
    try {
      await task();
    } catch {
      setError('generic');
    } finally {
      authMark(kind + '-end');
      setPending(null);
    }
  }

  useEffect(() => {
    if (resendAt <= now) return;
    const timer = setTimeout(() => setNow(Date.now()), 1000);
    return () => clearTimeout(timer);
  }, [resendAt, now]);
  const secondsLeft = Math.max(0, Math.ceil((resendAt - now) / 1000));

  const submit = (task: () => Promise<void>) => (event: FormEvent) => {
    event.preventDefault();
    if (ready && (step === 'code' || !action || captcha.ready)) void run('submit', task);
  };

  const address = email.trim();
  const leave = () => {
    setConfirmed(true);
    window.location.assign(next);
  };

  function go(to: Step) {
    setError(null);
    setFieldError(null);
    setProblem(null);
    setCode('');
    setStep(to);
  }

  function checkEmail(): boolean {
    if (EMAIL.test(address)) return true;
    setFieldError('email');
    return false;
  }

  /** After a first factor: settle the referrer, then the app code. */
  async function afterFirstFactor() {
    authMark('callback');
    const [settled, { data }] = await Promise.all([
      settleReferral(referralCode),
      supabaseBrowser().auth.mfa.getAuthenticatorAssuranceLevel(),
    ]);
    if (!data) throw new Error('assuranceUnavailable');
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

  async function signInWithPassword() {
    if (busy) return;
    setError(null);
    if (!checkEmail()) return;
    if (!password) {
      setFieldError('password');
      return;
    }
    setFieldError(null);

    const captchaToken = captcha.take();
    if (!captchaToken) return;
    const supabase = supabaseBrowser();
    const { data: open, error: lockError } = await supabase.rpc('password_sign_in_open', {
      p_email: address,
    });
    if (lockError || typeof open !== 'boolean') throw new Error('passwordGateUnavailable');
    if (open === false) {
      go('email-code');
      setError('passwordLocked');
      return;
    }
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: address,
      password,
      options: { captchaToken },
    });
    if (signInError) {
      if (isTooMany(signInError)) setError('tooMany');
      else if (isBanned(signInError)) setError('banned');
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
    await afterFirstFactor();
  }

  async function signUp() {
    if (busy) return;
    setError(null);
    if (!checkEmail()) return;
    setFieldError(null);
    const found = passwordProblem(password, address);
    setProblem(found);
    if (found) return;

    const captchaToken = captcha.take();
    if (!captchaToken) return;
    const { error: signUpError } = await supabaseBrowser().auth.signUp({
      email: address,
      password,
      options: { captchaToken },
    });

    if (signUpError) {
      if (isTooMany(signUpError)) setError('tooMany');
      else if (isCaptcha(signUpError)) setError('human');
      else if (signUpError.code === 'weak_password') setError('weakPassword');
      else setError('emailNotSent');
      return;
    }
    const sentAt = clock();
    setPassword('');
    // The account is made: a moment of the check before the code screen.
    setConfirmed(true);
    await new Promise((resolve) => setTimeout(resolve, CONFIRMED_MS));
    setConfirmed(false);
    codeSent('signup', sentAt);
  }

  /** Sends a sign-in code (never creates an account) or a reset code. */
  async function sendCode(kind: 'email' | 'recovery' | 'signup') {
    setError(null);
    if (!checkEmail()) return;
    setFieldError(null);

    const captchaToken = captcha.take();
    if (!captchaToken) return;
    const auth = supabaseBrowser().auth;
    const options = { captchaToken };
    const { error: sendError } =
      kind === 'recovery'
        ? await auth.resetPasswordForEmail(address, options)
        : kind === 'signup'
          ? await auth.resend({ type: 'signup', email: address, options })
          : await auth.signInWithOtp({
              email: address,
              options: { ...options, shouldCreateUser: false },
            });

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

  async function verifyEmailCode() {
    setError(null);
    if (!SIX_DIGITS.test(code)) {
      setFieldError('code');
      return;
    }
    setFieldError(null);

    const supabase = supabaseBrowser();
    const { error: verifyError } = await supabase.auth.verifyOtp({
      email: address,
      token: code,
      type: codeKind,
    });
    if (verifyError) {
      setError(isTooMany(verifyError) ? 'tooMany' : isBanned(verifyError) ? 'banned' : 'wrongCode');
      return;
    }
    if (codeKind === 'recovery') {
      setResetting(true);
      const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();

      if (!data) throw new Error('assuranceUnavailable');
      go(
        data.nextLevel === 'aal2' && data.currentLevel !== 'aal2'
          ? 'second-factor'
          : 'new-password',
      );
      return;
    }
    await afterFirstFactor();
  }

  async function verifySecondFactor() {
    setError(null);
    if (!SIX_DIGITS.test(code)) {
      setFieldError('code');
      return;
    }
    setFieldError(null);

    const result = await verifyAppCode(supabaseBrowser(), code);
    if (result !== 'ok') {
      setError(result === 'too-many' ? 'tooMany' : 'wrongAppCode');
      return;
    }

    if (resetting) go('new-password');
    else if (outcome === 'invalid' || outcome === 'self') setStep('referral-notice');
    else leave();
  }

  async function saveNewPassword() {
    setError(null);
    const found = passwordProblem(password, address);
    setProblem(found);
    if (found) return;

    const auth = supabaseBrowser().auth;
    const { error: updateError } = await auth.updateUser({ password });
    if (updateError) {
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

    const { error: googleError } = await supabaseBrowser().auth.signInWithIdToken({
      provider: 'google',
      token: credential,
      nonce,
    });
    if (googleError) {
      setError(isTooMany(googleError) ? 'tooMany' : isBanned(googleError) ? 'banned' : 'google');
      return;
    }
    await afterFirstFactor();
  }

  async function signInWithDevice() {
    if (busy || !sendable) return;
    setError(null);

    const token = captcha.take();
    if (!token) return;
    try {
      const { data, error } = await signInWithPasskey(supabaseBrowser(), token);
      if (error || !data?.session) {
        const problem = error && passkeyError(error);
        setError(
          error && isBanned(error)
            ? 'banned'
            : problem === 'cancelled'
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
    }
  }

  const errorNotice = error && <Notice kind="error" title={t(`errors.${error}`)} />;
  const sendable = ready && captcha.ready && !busy;
  const sendButton = (label: string, Icon: LucideIcon) => (
    <Button
      type={ready ? 'submit' : 'button'}
      size="large"
      disabled={!sendable && pending !== 'submit' && !confirmed}
      busy={pending === 'submit'}
      done={confirmed}
    >
      {pending !== 'submit' && !confirmed && (
        // Arrows point the way the reading goes.
        <Icon aria-hidden="true" className="size-5 shrink-0 rtl:-scale-x-100" />
      )}
      {label}
    </Button>
  );
  const emailField = (
    <TextField
      icon={Mail}
      label={t('signIn.email')}
      name="email"
      readOnly={!ready}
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
      readOnly={!ready}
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
  // One round icon per other way in; the name is spoken and shown on hover.
  const iconButton = (
    label: string,
    Icon: LucideIcon,
    key: NonNullable<typeof pending> | 'email-code',
    onClick: () => void,
    disabled: boolean,
  ) => (
    <li>
      <Button
        variant="secondary"
        title={label}
        className="size-11 min-h-11 px-0 py-0"
        disabled={disabled}
        busy={pending === key}
        onClick={onClick}
      >
        {pending !== key && <Icon aria-hidden="true" className="size-5" />}
        {/* Spoken text, not aria-label: a label would also match "Email" as a field name. */}
        <span className="sr-only">{label}</span>
      </Button>
    </li>
  );
  /** Google, a wallet, an emailed code and a passkey, as a row of icons under an "or" line. */
  const otherWays = (withPassword: boolean) => (
    <div className="flex flex-col gap-4">
      <p className="flex items-center gap-3 text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
        {t('signIn.or')}
      </p>
      <ul className="flex flex-wrap items-center justify-center gap-3">
        {googleClientId && (
          <li>
            <GoogleButton
              compact
              clientId={googleClientId}
              locale={locale}
              loadingText={t('signIn.googleLoading')}
              onCredential={(credential, nonce) =>
                void run('google', () => signInWithGoogle(credential, nonce))
              }
            />
          </li>
        )}
        {web3 &&
          iconButton(
            w('signIn'),
            Wallet,
            'wallet',
            () =>
              void run('wallet', async () => {
                setError(null);
                const walletModule = await import('./web3-sign-in');
                setWalletForm(() => walletModule.Web3SignIn);
              }),
            !ready || busy,
          )}
        {withPassword &&
          iconButton(t('signIn.useCode'), Mail, 'email-code', () => go('email-code'), busy)}
        {withPassword &&
          ready &&
          isPasskeyOrigin(passkeyOrigins) &&
          supportsPasskeys() &&
          iconButton(
            t('passkeys.signIn'),
            Fingerprint,
            'passkey',
            () => void run('passkey', signInWithDevice),
            !sendable && pending !== 'passkey',
          )}
      </ul>
      {pending === 'google' && <p role="status">{t('check.google')}</p>}
    </div>
  );

  if (timedOut) return <AuthRetry />;
  if (WalletForm && (step === 'sign-up' || step === 'password')) {
    return (
      <WalletForm
        locale={locale}
        projectId={projectId}
        siteKey={turnstileSiteKey}
        mode={mode}
        onDone={async () => {
          await afterFirstFactor();
          setWalletForm(null);
        }}
        onBack={() => setWalletForm(null)}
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
      <form className="flex flex-col gap-4" onSubmit={submit(verifySecondFactor)} noValidate>
        {heading(ShieldCheck, t('signIn.secondFactorTitle'), t('signIn.secondFactorText'))}
        {codeField}
        {errorNotice}
        <Button
          type={ready ? 'submit' : 'button'}
          disabled={!ready || pending === 'resend'}
          size="large"
          busy={pending === 'submit'}
          done={confirmed}
        >
          {pending !== 'submit' && !confirmed && (
            <Check aria-hidden="true" className="size-5 shrink-0" />
          )}
          {t('signIn.verify')}
        </Button>
      </form>
    );
  }

  if (step === 'new-password') {
    return (
      <form className="flex flex-col gap-4" onSubmit={submit(saveNewPassword)} noValidate>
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
        <Button
          type={ready ? 'submit' : 'button'}
          disabled={!ready || pending === 'resend'}
          size="large"
          busy={pending === 'submit'}
        >
          {pending !== 'submit' && !confirmed && (
            <Check aria-hidden="true" className="size-5 shrink-0" />
          )}
          {t('reset.save')}
        </Button>
      </form>
    );
  }

  if (step === 'code') {
    const resend = codeKind === 'email' ? 'email' : codeKind;
    return (
      <form className="flex flex-col gap-4" onSubmit={submit(verifyEmailCode)} noValidate>
        {heading(MailCheck, t(`codeTitles.${codeKind}`), t('signIn.codeSent', { email: address }))}
        {codeKind === 'signup' && (
          <p className="text-muted-foreground">{t('signUp.alreadyHint')}</p>
        )}
        {codeField}
        {errorNotice}
        {captcha.widget}
        <Button
          type={ready ? 'submit' : 'button'}
          disabled={!ready || pending === 'resend'}
          size="large"
          busy={pending === 'submit'}
          done={confirmed}
        >
          {pending !== 'submit' && !confirmed && (
            <Check aria-hidden="true" className="size-5 shrink-0" />
          )}
          {t('signIn.verify')}
        </Button>
        <Button
          variant="secondary"
          onClick={() => void run('resend', () => sendCode(resend))}
          busy={pending === 'resend'}
          disabled={secondsLeft > 0 || !sendable}
        >
          {secondsLeft > 0 ? t('signIn.resendIn', { seconds: secondsLeft }) : t('signIn.resend')}
        </Button>
        <Button
          variant="plain"
          disabled={busy}
          onClick={() => go(mode === 'sign-up' ? 'sign-up' : 'password')}
        >
          {t('signIn.changeEmail')}
        </Button>
      </form>
    );
  }

  if (step === 'email-code' || step === 'forgot') {
    const kind = step === 'forgot' ? 'recovery' : 'email';
    return (
      <div className="flex flex-col gap-6">
        <form className="flex flex-col gap-4" onSubmit={submit(() => sendCode(kind))} noValidate>
          {step === 'forgot'
            ? heading(LockKeyhole, t('reset.title'), t('reset.intro'))
            : heading(Mail, t('emailCode.title'), t('emailCode.intro'))}
          {emailField}
          {errorNotice}
          {captcha.widget}
          {sendButton(t('signIn.sendCode'), Send)}
        </form>
        <Button variant="plain" disabled={busy} onClick={() => go('password')}>
          {t('emailCode.back')}
        </Button>
      </div>
    );
  }

  if (step === 'sign-up') {
    return (
      <div className="flex flex-col gap-6">
        <form className="flex flex-col gap-4" onSubmit={submit(signUp)} noValidate>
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
            icon={Ticket}
            label={t('signIn.referralCode')}
            hint={t('signIn.referralHint')}
            name="referral"
            readOnly={!ready}
            autoCapitalize="characters"
            maxLength={8}
            value={referralCode}
            onChange={(event) => setReferralCode(event.target.value.toUpperCase())}
          />
          {errorNotice}
          {captcha.widget}
          {sendButton(t('signUp.submit'), UserPlus)}
        </form>
        {(googleClientId || web3) && otherWays(false)}
      </div>
    );
  }

  // The password, the usual way in.
  return (
    <div className="flex flex-col gap-6">
      <form className="flex flex-col gap-4" onSubmit={submit(signInWithPassword)} noValidate>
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
            onClick={() => void run('resend', () => sendCode('signup'))}
            disabled={!sendable}
            busy={pending === 'resend'}
          >
            {t('signUp.confirmAgain')}
          </Button>
        )}
        {captcha.widget}
        {sendButton(t('signIn.submit'), LogIn)}
        <div className="flex flex-col items-center">
          <Button variant="plain" disabled={busy} onClick={() => go('forgot')}>
            {t('signIn.forgot')}
          </Button>
        </div>
      </form>
      {otherWays(true)}
    </div>
  );
}
