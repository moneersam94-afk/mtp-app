'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { useRouter } from '@/i18n/navigation';
import { passwordProblem, type PasswordProblem } from '@/lib/auth/password';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { PasswordField } from './password-field';

/**
 * The password an email account made before passwords chooses once, at its next sign-in
 * (task 1.9e). The person has just proved the address with its code, so nothing more is
 * asked. The page is read again afterwards and leads on.
 */
export function SetPasswordForm({ email }: { email: string }) {
  const t = useTranslations('auth');
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState<PasswordProblem | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    setFailed(false);
    const found = passwordProblem(password, email);
    setProblem(found);
    if (found) return;
    setBusy(true);
    const { error } = await supabaseBrowser().auth.updateUser({ password });
    setBusy(false);
    if (error) {
      if (error.code === 'weak_password') setProblem('common');
      else setFailed(true);
      return;
    }
    router.refresh();
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={save} noValidate>
      <PasswordField
        label={t('password.new')}
        name="new-password"
        kind="new"
        value={password}
        onChange={setPassword}
        problem={problem}
      />
      {failed && <Notice kind="error" title={t('errors.generic')} />}
      <Button type="submit" busy={busy}>
        {t('password.setSubmit')}
      </Button>
    </form>
  );
}
