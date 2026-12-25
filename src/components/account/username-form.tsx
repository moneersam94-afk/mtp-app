'use client';

import { Check, CircleAlert, LoaderCircle } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { formatLocalTime } from '@/components/wallet/local-time';
import { Checkbox, CodeField } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { useReady } from '@/lib/use-ready';
import { supabaseBrowser } from '@/lib/supabase/browser';
import {
  isUsernameForm,
  isUsernameStatus,
  normalizeUsername,
  retryAt,
  USERNAME_MAX,
  usernameErrorKey,
  type UsernameErrorKey,
  type UsernameStatus,
} from '@/lib/username';

/** How long typing must pause before the name is checked. */
const CHECK_DELAY_MS = 400;

type Live = { name: string; status: UsernameStatus | 'checking' };

/**
 * Choosing a username (the welcome page) or changing it (profile settings). While the
 * person types, the database says whether the name is free; it decides again on saving
 * (supabase/migrations/..._usernames.sql).
 */
export function UsernameForm({
  mode,
  next,
  submitLabel,
  askActivity = false,
}: {
  mode: 'choose' | 'change';
  /** The welcome page also asks whether to appear in the landing page's activity list. */
  askActivity?: boolean;
  /** Where the welcome page leads once a name is chosen. */
  next?: string;
  submitLabel: string;
}) {
  const t = useTranslations('profile');
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [value, setValue] = useState('');
  const [live, setLive] = useState<Live | null>(null);
  const [refused, setRefused] = useState<{ key: UsernameErrorKey; at: string | null } | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  // Off until the person ticks it: the list shows only people who chose to appear.
  const [showActivity, setShowActivity] = useState(false);
  const ready = useReady();
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const latest = useRef('');
  const name = normalizeUsername(value);

  useEffect(() => {
    latest.current = name;
    if (!name || !isUsernameForm(name)) return;
    const timer = window.setTimeout(async () => {
      setLive({ name, status: 'checking' });
      const { data, error } = await supabaseBrowser().rpc('check_username', {
        p_username: name,
      });
      // An answer for a name the person has already changed is dropped.
      if (latest.current !== name) return;
      setLive(error || !isUsernameStatus(data) ? null : { name, status: data });
    }, CHECK_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [name]);

  // What is shown under the field for the name as typed now.
  const status: Live['status'] | null = !name
    ? null
    : name.length >= 3 && !isUsernameForm(name)
      ? 'invalid'
      : live?.name === name
        ? live.status
        : null;

  const fieldError =
    refused && (refused.key === 'invalid' || refused.key === 'taken' || refused.key === 'reserved')
      ? t(`username.errors.${refused.key}`)
      : null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    if (!isUsernameForm(name)) {
      setRefused({ key: 'invalid', at: null });
      return;
    }
    setRefused(null);
    setBusy(true);
    const { error } = await supabaseBrowser().rpc('set_my_username', {
      p_username: name,
      p_request_id: requestId,
    });
    if (error) {
      setBusy(false);
      setRefused({ key: usernameErrorKey(error), at: retryAt(error) });
      // A refused name may be retried as a new request once it changes.
      setRequestId(crypto.randomUUID());
      return;
    }
    if (askActivity && showActivity) {
      // Best effort: if it fails the person stays hidden, and can turn it on in settings.
      await supabaseBrowser().rpc('set_my_activity_visibility', { p_show: true });
    }
    if (mode === 'choose' && next) {
      // A full load, so the proxy reads the new name and the header shows it.
      window.location.assign(next);
      return;
    }
    setBusy(false);
    setSaved(true);
    setValue('');
    setLive(null);
    setRequestId(crypto.randomUUID());
    router.refresh();
  }

  const notice =
    refused && !fieldError
      ? refused.key === 'too_soon' && refused.at
        ? t('username.errors.too_soon_at', {
            time: formatLocalTime(refused.at, locale),
          })
        : t(`username.errors.${refused.key}`)
      : null;

  return (
    <form className="flex flex-col gap-4" onSubmit={submit} noValidate data-testid="username-form">
      <div className="flex flex-col gap-1">
        <CodeField
          label={t('username.label')}
          hint={t('username.hint')}
          name="username"
          autoComplete="username"
          maxLength={USERNAME_MAX}
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            setRefused(null);
            setSaved(false);
          }}
          data-testid="username-input"
          {...(fieldError && { error: fieldError })}
        />
        <p
          role="status"
          className="min-h-6 text-sm"
          data-testid="username-status"
          data-status={status ?? ''}
        >
          {status && <StatusLine status={status} label={statusLabel(t, status)} />}
        </p>
      </div>
      {askActivity && (
        <Checkbox
          label={t('activity.choice')}
          checked={showActivity}
          onChange={(event) => setShowActivity(event.target.checked)}
          data-testid="activity-choice"
        />
      )}
      {notice && <Notice kind="error" title={notice} />}
      {saved && <Notice title={t('page.saved')} />}
      <div>
        <Button
          type={ready ? 'submit' : 'button'}
          busy={busy || !ready}
          data-testid="username-submit"
        >
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

function statusLabel(t: ReturnType<typeof useTranslations<'profile'>>, status: Live['status']) {
  return status === 'checking' ? t('username.checking') : t(`username.status.${status}`);
}

function StatusLine({ status, label }: { status: Live['status']; label: string }) {
  const good = status === 'available' || status === 'yours';
  const Icon = status === 'checking' ? LoaderCircle : good ? Check : CircleAlert;
  return (
    <span
      className={
        status === 'checking' || good
          ? 'flex items-center gap-1 text-muted-foreground'
          : 'flex items-center gap-1 text-destructive'
      }
    >
      <Icon
        aria-hidden="true"
        className={
          status === 'checking' ? 'size-4 shrink-0 motion-safe:animate-spin' : 'size-4 shrink-0'
        }
      />
      <span>{label}</span>
    </span>
  );
}
