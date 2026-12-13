'use client';

import type { Factor } from '@supabase/supabase-js';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { CodeField } from '@/components/ui/field';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { verifyAppCode } from './verify-app-code';

// Approved by the owner: a phone and one backup device. Also set in Supabase Auth
// (max_enrolled_factors), which enforces it.
const MAX_DEVICES = 2;
const SIX_DIGITS = /^[0-9]{6}$/;

type Enrollment = { factorId: string; qrCode: string; secret: string };
type Message = {
  kind: 'info' | 'error';
  key:
    | 'errors.generic'
    | 'errors.tooMany'
    | 'errors.wrongAppCode'
    | 'security.added'
    | 'security.removed';
};

export function TwoFactorSettings() {
  const t = useTranslations('auth');
  const [devices, setDevices] = useState<Factor[] | null>(null);
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);

  const load = useCallback(async () => {
    const { data } = await supabaseBrowser().auth.mfa.listFactors();
    setDevices(data?.totp ?? []);
  }, []);

  useEffect(() => {
    let active = true;
    void supabaseBrowser()
      .auth.mfa.listFactors()
      .then(({ data }) => {
        if (active) setDevices(data?.totp ?? []);
      });
    return () => {
      active = false;
    };
  }, []);

  async function startEnrollment() {
    setMessage(null);
    setBusy(true);
    const supabase = supabaseBrowser();
    // A device that was never confirmed would block a new one; it was never usable anyway.
    const { data: all } = await supabase.auth.mfa.listFactors();
    for (const factor of all?.all ?? []) {
      if (factor.factor_type === 'totp' && factor.status === 'unverified') {
        await supabase.auth.mfa.unenroll({ factorId: factor.id });
      }
    }
    const { data, error } = await supabase.auth.mfa.enroll({
      factorType: 'totp',
      friendlyName: `device-${Date.now()}`,
    });
    setBusy(false);
    if (error || !data) {
      setMessage({ kind: 'error', key: 'errors.generic' });
      return;
    }
    setCode('');
    setCodeError(false);
    setEnrollment({ factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret });
  }

  async function confirmEnrollment(event: FormEvent) {
    event.preventDefault();
    if (!enrollment) return;
    if (!SIX_DIGITS.test(code)) {
      setCodeError(true);
      return;
    }
    setCodeError(false);
    setBusy(true);
    const result = await verifyAppCode(supabaseBrowser(), code, enrollment.factorId);
    setBusy(false);
    if (result !== 'ok') {
      setMessage({
        kind: 'error',
        key: result === 'too-many' ? 'errors.tooMany' : 'errors.wrongAppCode',
      });
      return;
    }
    setEnrollment(null);
    setMessage({ kind: 'info', key: 'security.added' });
    await load();
  }

  async function cancelEnrollment() {
    if (enrollment) await supabaseBrowser().auth.mfa.unenroll({ factorId: enrollment.factorId });
    setEnrollment(null);
    setMessage(null);
  }

  async function confirmRemoval(event: FormEvent) {
    event.preventDefault();
    if (!removing) return;
    if (!SIX_DIGITS.test(code)) {
      setCodeError(true);
      return;
    }
    setCodeError(false);
    setBusy(true);
    const supabase = supabaseBrowser();
    // A fresh code from the device itself, so a borrowed open session cannot remove it.
    const result = await verifyAppCode(supabase, code, removing);
    const removed =
      result === 'ok' && !(await supabase.auth.mfa.unenroll({ factorId: removing })).error;
    setBusy(false);
    if (!removed) {
      setMessage({
        kind: 'error',
        key: result === 'too-many' ? 'errors.tooMany' : 'errors.wrongAppCode',
      });
      return;
    }
    setRemoving(null);
    setMessage({ kind: 'info', key: 'security.removed' });
    // The session drops back to one factor once the last device is gone.
    await supabase.auth.refreshSession();
    await load();
  }

  const codeField = (
    <CodeField
      label={t('signIn.code')}
      name="code"
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={6}
      value={code}
      onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
      {...(codeError && { error: t('signIn.codeError') })}
    />
  );

  return (
    <section aria-labelledby="two-factor-title" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="two-factor-title" className="text-lg font-semibold">
          {t('security.title')}
        </h2>
        <p className="text-muted-foreground">{t('security.intro')}</p>
      </div>

      {message && <Notice kind={message.kind} title={t(message.key)} />}

      {devices && devices.length === 0 && !enrollment && (
        <p data-testid="two-factor-off">{t('security.off')}</p>
      )}

      {devices && devices.length > 0 && (
        <ul className="flex flex-col divide-y divide-border">
          {devices.map((device, index) => (
            <li key={device.id} className="flex flex-col gap-3 py-3">
              <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <span>{t('security.device', { number: index + 1 })}</span>
                {removing !== device.id && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setMessage(null);
                      setCode('');
                      setCodeError(false);
                      setEnrollment(null);
                      setRemoving(device.id);
                    }}
                  >
                    {t('security.remove')}
                  </Button>
                )}
              </div>
              {removing === device.id && (
                <form className="flex flex-col gap-3" onSubmit={confirmRemoval} noValidate>
                  <p className="text-muted-foreground">{t('security.removeConfirm')}</p>
                  {codeField}
                  <div className="flex flex-wrap gap-3">
                    <Button type="submit" variant="destructive" busy={busy}>
                      {t('security.confirmRemove')}
                    </Button>
                    <Button variant="plain" onClick={() => setRemoving(null)}>
                      {t('security.cancel')}
                    </Button>
                  </div>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}

      {enrollment ? (
        <form className="flex flex-col gap-4" onSubmit={confirmEnrollment} noValidate>
          <p>{t('security.scan')}</p>
          {/* A data URL made by Supabase Auth, with its own white background and quiet zone. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={enrollment.qrCode}
            alt={t('security.qrAlt')}
            width={200}
            height={200}
            className="self-center rounded-md"
          />
          <div className="flex flex-col gap-1">
            <p className="font-semibold">{t('security.secret')}</p>
            <p dir="ltr" className="font-mono break-all select-all" data-testid="totp-secret">
              {enrollment.secret}
            </p>
          </div>
          {codeField}
          <div className="flex flex-wrap gap-3">
            <Button type="submit" busy={busy}>
              {t('security.turnOn')}
            </Button>
            <Button variant="plain" onClick={() => void cancelEnrollment()}>
              {t('security.cancel')}
            </Button>
          </div>
        </form>
      ) : (
        devices &&
        !removing &&
        (devices.length < MAX_DEVICES ? (
          <Button
            variant={devices.length === 0 ? 'primary' : 'secondary'}
            busy={busy}
            onClick={() => void startEnrollment()}
          >
            {t(devices.length === 0 ? 'security.add' : 'security.addBackup')}
          </Button>
        ) : (
          <p className="text-muted-foreground">{t('security.limit')}</p>
        ))
      )}

      <p className="text-sm text-muted-foreground">{t('security.lost')}</p>
    </section>
  );
}
