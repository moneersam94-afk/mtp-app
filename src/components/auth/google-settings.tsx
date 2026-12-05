'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { useRouter } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { SIGN_IN_PATH, withLocale } from '@/lib/auth/paths';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { GoogleButton } from './google-button';

type Message = 'linked' | 'unlinked' | 'otherEmail' | 'google' | 'lastMethod' | 'generic';

/** The address inside Google's token, read only to compare it before anything is sent. */
export function googleTokenEmail(credential: string): string | null {
  const part = credential.split('.')[1];
  if (!part) return null;
  try {
    // Base64url without padding; not every browser's atob accepts it so.
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const json = atob(base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '='));
    const payload = JSON.parse(json) as { email?: unknown; email_verified?: unknown };
    return typeof payload.email === 'string' && payload.email_verified !== false
      ? payload.email.trim().toLowerCase()
      : null;
  } catch {
    return null;
  }
}

/**
 * Google in "Sign-in and security" (task 1.9e). Linking works only for the Google account
 * with this account's own email: Supabase Auth then links it by itself. Another address is
 * refused here, before anything is sent. Unlinking needs another way in (a password or the
 * email sign-in); the database checks that and sends the security notice.
 */
export function GoogleSettings({
  email,
  userId,
  googleEmail,
  canUnlink,
  googleClientId,
}: {
  email: string;
  userId: string;
  googleEmail: string | null;
  canUnlink: boolean;
  googleClientId?: string;
}) {
  const t = useTranslations('auth');
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [message, setMessage] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);
  // Google's script is loaded only when asked for, not on every visit of this page.
  const [linking, setLinking] = useState(false);

  async function link(credential: string, nonce: string) {
    setMessage(null);
    if (googleTokenEmail(credential) !== email.trim().toLowerCase()) {
      setMessage('otherEmail');
      return;
    }
    setBusy(true);
    const auth = supabaseBrowser().auth;
    const { data, error } = await auth.signInWithIdToken({
      provider: 'google',
      token: credential,
      nonce,
    });
    if (error) {
      setBusy(false);
      setMessage('google');
      return;
    }
    // Supabase Auth links a Google account with the same confirmed address. Anything else
    // would be another account: leave it at once.
    if (data.user?.id !== userId) {
      await auth.signOut({ scope: 'local' });
      window.location.assign(
        new URL(withLocale(locale, SIGN_IN_PATH), window.location.origin).href,
      );
      return;
    }
    // The new session starts with one factor: the authenticator app is asked again.
    const { data: level } = await auth.mfa.getAuthenticatorAssuranceLevel();
    if (level?.nextLevel === 'aal2' && level.currentLevel !== 'aal2') {
      // A full load: the sign-in page starts at the authenticator step.
      const target = new URL(withLocale(locale, SIGN_IN_PATH), window.location.origin);
      target.searchParams.set('next', withLocale(locale, '/account/settings/security'));
      window.location.assign(target.href);
      return;
    }
    setBusy(false);
    setMessage('linked');
    router.refresh();
  }

  async function unlink() {
    setMessage(null);
    setBusy(true);
    const { error } = await supabaseBrowser().rpc('unlink_my_google');
    setBusy(false);
    if (error) {
      setMessage(error.hint === 'last_method' ? 'lastMethod' : 'generic');
      return;
    }
    setMessage('unlinked');
    router.refresh();
  }

  const notice =
    message &&
    (message === 'linked' || message === 'unlinked' ? (
      <Notice title={t(`google.${message}`)} />
    ) : (
      <Notice
        kind="error"
        title={t(message === 'generic' ? 'errors.generic' : `google.errors.${message}`)}
      />
    ));

  return (
    <section aria-labelledby="google-title" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="google-title" className="text-lg font-semibold">
          {t('google.title')}
        </h2>
        <p className="text-muted-foreground" data-testid="google-state">
          {googleEmail ? t('google.linkedTo', { email: googleEmail }) : t('google.notLinked')}
        </p>
      </div>
      {notice}
      {googleEmail ? (
        canUnlink ? (
          <div>
            <Button variant="secondary" onClick={() => void unlink()} busy={busy}>
              {t('google.unlink')}
            </Button>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t('google.onlyWay')}</p>
        )
      ) : googleClientId ? (
        <>
          <p className="text-sm text-muted-foreground">{t('google.sameEmail', { email })}</p>
          {linking ? (
            <GoogleButton
              clientId={googleClientId}
              locale={locale}
              loadingText={t('signIn.googleLoading')}
              onCredential={(credential, nonce) => void link(credential, nonce)}
            />
          ) : (
            <div>
              <Button variant="secondary" onClick={() => setLinking(true)}>
                {t('google.link')}
              </Button>
            </div>
          )}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{t('google.unavailable')}</p>
      )}
    </section>
  );
}
