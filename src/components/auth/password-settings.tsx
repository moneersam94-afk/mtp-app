'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { CodeField } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import { passwordProblem, type PasswordProblem } from '@/lib/auth/password';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { PasswordField } from './password-field';

const SIX_DIGITS = /^[0-9]{6}$/;

/**
 * - change: the current password, then the new one;
 * - set: a first password (a Google account), or a new one when the current is forgotten.
 * Either way a code is sent to the email and must be entered before anything changes.
 */
type Flow = 'change' | 'set';
type Step = 'closed' | 'passwords' | 'code';
type Message =
  'changed' | 'set' | 'wrongPassword' | 'tooManyPasswords' | 'wrongCode' | 'tooMany' | 'generic';

/**
 * The password part of "Sign-in and security" (task 1.9e). Every change needs a code sent
 * to the account's email; a change also needs the current password. Afterwards every other
 * device is signed out, and a security notice is sent by the database.
 */
export function PasswordSettings({ email, hasPassword }: { email: string; hasPassword: boolean }) {
  const t = useTranslations('auth');
  const router = useRouter();
  const [flow, setFlow] = useState<Flow>('change');
  const [step, setStep] = useState<Step>('closed');
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState<PasswordProblem | null>(null);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);

  function open(next: Flow) {
    setFlow(next);
    setStep('passwords');
    setCurrent('');
    setPassword('');
    setProblem(null);
    setCode('');
    setMessage(null);
  }

  /** Checks what was typed, then sends the email code. */
  async function sendCode(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    const found = passwordProblem(password, email);
    setProblem(found);
    if (found) return;
    setBusy(true);
    const supabase = supabaseBrowser();
    if (flow === 'change') {
      const { data: right, error } = await supabase.rpc('check_my_password', {
        p_password: current,
      });
      if (error || right !== true) {
        setBusy(false);
        setMessage(
          error?.hint === 'too_many_passwords'
            ? 'tooManyPasswords'
            : error
              ? 'generic'
              : 'wrongPassword',
        );
        return;
      }
    }
    const { error } = await supabase.auth.reauthenticate();
    setBusy(false);
    if (error) {
      setMessage(error.status === 429 ? 'tooMany' : 'generic');
      return;
    }
    setCode('');
    setStep('code');
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    if (!SIX_DIGITS.test(code)) {
      setCodeError(true);
      return;
    }
    setCodeError(false);
    setBusy(true);
    const supabase = supabaseBrowser();
    // Supabase Auth checks the code itself only for sessions older than a day.
    const { data: right, error: checkError } = await supabase.rpc('check_my_security_code', {
      p_code: code,
    });
    if (checkError || right !== true) {
      setBusy(false);
      setMessage(
        checkError?.hint === 'too_many_passwords'
          ? 'tooManyPasswords'
          : checkError
            ? 'generic'
            : 'wrongCode',
      );
      return;
    }
    const auth = supabase.auth;
    const { error } = await auth.updateUser({ password, nonce: code });
    if (error) {
      setBusy(false);
      if (error.code === 'weak_password') {
        setProblem('common');
        setStep('passwords');
      } else setMessage(error.status === 429 ? 'tooMany' : 'wrongCode');
      return;
    }
    // Only this device stays signed in.
    await auth.signOut({ scope: 'others' });
    setBusy(false);
    setStep('closed');
    setMessage(hasPassword && flow === 'change' ? 'changed' : 'set');
    router.refresh();
  }

  const notice =
    message &&
    (message === 'changed' || message === 'set' ? (
      <Notice title={t(`password.done.${message}`)} />
    ) : (
      <Notice
        kind="error"
        title={t(message === 'tooManyPasswords' ? 'password.tooMany' : `errors.${message}`)}
      />
    ));

  return (
    <section aria-labelledby="password-title" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="password-title" className="text-lg font-semibold">
          {t('password.title')}
        </h2>
        <p className="text-muted-foreground" data-testid="password-state">
          {hasPassword ? t('password.isSet') : t('password.notSet')}
        </p>
      </div>
      {!hasPassword && step === 'closed' && (
        <Notice title={t('password.reminderTitle')}>{t('password.reminder')}</Notice>
      )}
      {notice}

      {step === 'closed' && (
        <div className="flex flex-col items-start gap-2">
          {hasPassword ? (
            <>
              <Button variant="secondary" onClick={() => open('change')}>
                {t('password.change')}
              </Button>
              <Button variant="plain" onClick={() => open('set')}>
                {t('password.forgot')}
              </Button>
            </>
          ) : (
            <Button variant="secondary" onClick={() => open('set')}>
              {t('password.set')}
            </Button>
          )}
        </div>
      )}

      {step === 'passwords' && (
        <form className="flex flex-col gap-4" onSubmit={sendCode} noValidate>
          {flow === 'change' && hasPassword && (
            <PasswordField
              label={t('password.current')}
              name="current-password"
              kind="current"
              value={current}
              onChange={setCurrent}
            />
          )}
          <PasswordField
            label={t('password.new')}
            name="new-password"
            kind="new"
            value={password}
            onChange={setPassword}
            problem={problem}
          />
          <p className="text-sm text-muted-foreground">{t('password.codeNote', { email })}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" busy={busy}>
              {t('password.continue')}
            </Button>
            <Button variant="plain" onClick={() => setStep('closed')}>
              {t('password.cancel')}
            </Button>
          </div>
        </form>
      )}

      {step === 'code' && (
        <form className="flex flex-col gap-4" onSubmit={save} noValidate>
          <p>{t('signIn.codeSent', { email })}</p>
          <CodeField
            label={t('signIn.code')}
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            required
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
            {...(codeError && { error: t('signIn.codeError') })}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" busy={busy}>
              {t('password.save')}
            </Button>
            <Button variant="plain" onClick={() => setStep('closed')}>
              {t('password.cancel')}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
