'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { TextField } from '@/components/ui/field';
import {
  deletePasskey,
  isPasskeyOrigin,
  listPasskeys,
  PASSKEY_NAME_MAX,
  passkeyError,
  registerPasskey,
  renamePasskey,
  supportsPasskeys,
  type Passkey,
} from '@/lib/auth/passkeys';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { useReady } from '@/lib/use-ready';

type Edit = { id: string; name: string };
type Message = {
  kind: 'info' | 'error';
  key: 'registered' | 'renamed' | 'deleted' | ReturnType<typeof passkeyError>;
};

export function PasskeySettings({ origins }: { origins: string[] }) {
  const ready = useReady();
  if (!ready || !isPasskeyOrigin(origins)) return null;
  return <PasskeyList />;
}

function PasskeyList() {
  const t = useTranslations('auth.passkeys');
  const format = useFormatter();
  const [keys, setKeys] = useState<Passkey[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Edit | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [message, setMessage] = useState<Message | null>(null);

  async function load() {
    try {
      const { data, error } = await listPasskeys(supabaseBrowser());
      if (error) throw error;
      setKeys(data);
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }

  useEffect(() => {
    let active = true;
    void listPasskeys(supabaseBrowser())
      .then(({ data, error }) => {
        if (!active) return;
        if (error) setLoadError(true);
        else setKeys(data);
      })
      .catch(() => {
        if (active) setLoadError(true);
      });
    return () => {
      active = false;
    };
  }, []);

  async function change(
    action: 'registered' | 'renamed' | 'deleted',
    operation: () => Promise<{ error: Parameters<typeof passkeyError>[0] | null }>,
  ) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const { error } = await operation();
      if (error) {
        setMessage({ kind: 'error', key: passkeyError(error) });
        return;
      }
      setEditing(null);
      setRemoving(null);
      setMessage({ kind: 'info', key: action });
      await load();
    } catch {
      setMessage({ kind: 'error', key: 'failed' });
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (!editing?.name.trim() || editing.name.trim().length > PASSKEY_NAME_MAX) return;
    void change('renamed', () => renamePasskey(supabaseBrowser(), editing.id, editing.name));
  }

  const date = (value: string) => format.dateTime(new Date(value), { dateStyle: 'medium' });

  return (
    <section
      id="passkeys"
      aria-labelledby="passkeys-title"
      className="flex scroll-mt-24 flex-col gap-4 rounded-2xl bg-card p-5"
    >
      <div className="flex flex-col gap-1">
        <h2 id="passkeys-title" className="text-lg font-semibold">
          {t('title')}
        </h2>
        <p className="text-muted-foreground">{t('intro')}</p>
      </div>
      {message && <Notice kind={message.kind} title={t(message.key)} />}
      {loadError ? (
        <>
          <Notice kind="error" title={t('loadFailed')} />
          <Button variant="secondary" onClick={() => void load()}>
            {t('retry')}
          </Button>
        </>
      ) : keys === null ? (
        <p role="status" className="text-muted-foreground">
          {t('loading')}
        </p>
      ) : (
        <>
          {keys.length === 0 ? (
            <p className="text-muted-foreground">{t('empty')}</p>
          ) : (
            <ul className="flex flex-col divide-y">
              {keys.map((key) => (
                <li key={key.id} className="flex min-w-0 flex-col gap-3 py-3">
                  <div>
                    <p className="font-semibold wrap-anywhere">
                      <bdi>{key.friendly_name || t('unnamed')}</bdi>
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {t('created', { date: date(key.created_at) })}
                    </p>
                    {key.last_used_at && (
                      <p className="text-sm text-muted-foreground">
                        {t('lastUsed', { date: date(key.last_used_at) })}
                      </p>
                    )}
                  </div>
                  {editing?.id === key.id ? (
                    <form className="flex flex-col gap-3" onSubmit={save}>
                      <TextField
                        label={t('name')}
                        value={editing.name}
                        required
                        maxLength={PASSKEY_NAME_MAX}
                        disabled={busy}
                        onChange={(event) => setEditing({ id: key.id, name: event.target.value })}
                      />
                      <div className="flex flex-wrap gap-2">
                        <Button type="submit" busy={busy} disabled={!editing.name.trim()}>
                          {t('save')}
                        </Button>
                        <Button variant="plain" disabled={busy} onClick={() => setEditing(null)}>
                          {t('cancel')}
                        </Button>
                      </div>
                    </form>
                  ) : removing === key.id ? (
                    <div className="flex flex-col gap-2">
                      <p>{t('confirmDelete')}</p>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="destructive"
                          busy={busy}
                          onClick={() =>
                            void change('deleted', () => deletePasskey(supabaseBrowser(), key.id))
                          }
                        >
                          {t('deleteConfirm')}
                        </Button>
                        <Button variant="plain" disabled={busy} onClick={() => setRemoving(null)}>
                          {t('cancel')}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={() => {
                          setRemoving(null);
                          setEditing({ id: key.id, name: key.friendly_name ?? '' });
                        }}
                      >
                        {t('rename')}
                      </Button>
                      <Button
                        variant="plain"
                        disabled={busy}
                        onClick={() => {
                          setEditing(null);
                          setRemoving(key.id);
                        }}
                      >
                        {t('delete')}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {supportsPasskeys() ? (
            <div>
              <Button
                variant="secondary"
                busy={busy}
                onClick={() => void change('registered', () => registerPasskey(supabaseBrowser()))}
              >
                {t('register')}
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t('unsupported')}</p>
          )}
        </>
      )}
    </section>
  );
}
