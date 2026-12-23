'use client';

import { LockKeyhole } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Checkbox, TextField } from '@/components/ui/field';
import { useReady } from '@/lib/use-ready';
import { MIN_PASSWORD_LENGTH, type PasswordProblem } from '@/lib/auth/password';

/**
 * A password, hidden by default with a switch to show it. A new password names the rule
 * under it and the browser may suggest a strong one; a current one lets it fill the saved one.
 */
export function PasswordField({
  label,
  name,
  value,
  onChange,
  kind,
  problem,
  error,
}: {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  kind: 'new' | 'current';
  /** Why a new password cannot be used. */
  problem?: PasswordProblem | null;
  /** Any other message under the field. */
  error?: string | null;
}) {
  const t = useTranslations('auth.password');
  const ready = useReady();
  const [shown, setShown] = useState(false);
  const message = problem ? t(`problems.${problem}`, { min: MIN_PASSWORD_LENGTH }) : error;

  return (
    <div className="flex flex-col gap-1">
      <TextField
        icon={LockKeyhole}
        label={label}
        name={name}
        readOnly={!ready}
        type={shown ? 'text' : 'password'}
        autoComplete={kind === 'new' ? 'new-password' : 'current-password'}
        autoCapitalize="none"
        spellCheck={false}
        required
        value={value}
        onChange={(event) => onChange(event.target.value)}
        {...(kind === 'new' && { hint: t('rule', { min: MIN_PASSWORD_LENGTH }) })}
        {...(message && { error: message })}
      />
      <Checkbox
        label={t('show')}
        checked={shown}
        onChange={(event) => setShown(event.target.checked)}
      />
    </div>
  );
}
