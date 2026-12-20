'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { CodeField } from '@/components/ui/field';
import { WalletPicker } from '@/components/wallet/wallet-picker';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { proveWallet } from '@/lib/auth/web3';
import { verifyAppCode } from './verify-app-code';
import type { WalletConnection } from '@/lib/wallet/web3';

export function Web3Settings({
  address,
  projectId,
  hasTotp,
  signInPath,
}: {
  address: string | null;
  projectId: string;
  hasTotp: boolean;
  signInPath: string;
}) {
  const t = useTranslations('web3');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<'authError' | 'reauth' | 'collision' | null>(null);
  async function authorize() {
    const client = supabaseBrowser();
    if (hasTotp && (await verifyAppCode(client, code)) !== 'ok') return false;
    const { error } = await client.rpc('authorize_web3_change');
    return !error;
  }
  async function change(wallet?: WalletConnection) {
    setBusy(true);
    setError(null);
    try {
      if (!(await authorize())) {
        setError('reauth');
        return;
      }
      if (wallet) {
        const status = await proveWallet(wallet, 'link');
        if (status !== 'linked') {
          setError(status === 'collision' ? 'collision' : 'authError');
          return;
        }
      } else {
        const { error } = await supabaseBrowser().rpc('remove_web3_wallet');
        if (error) {
          setError('authError');
          return;
        }
      }
      setEditing(false);
      setRemoving(false);
      setCode('');
      const active = await supabaseBrowser().rpc('get_my_web3_wallet');
      if (active.error) {
        await supabaseBrowser().auth.signOut({ scope: 'local' });
        window.location.assign(signInPath);
      } else router.refresh();
    } catch {
      setError('authError');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="flex scroll-mt-24 flex-col gap-3 rounded-2xl bg-card p-5" id="web3">
      <h2 className="text-lg font-semibold">{t('linkedWallet')}</h2>
      <p className="text-muted-foreground">{t('settingsInfo')}</p>
      {address && (
        <bdi dir="ltr" className="font-mono break-all">
          {address}
        </bdi>
      )}
      {error && <Notice kind="error" title={t(error)} />}
      {error === 'reauth' && (
        <Button
          variant="secondary"
          onClick={async () => {
            await supabaseBrowser().auth.signOut({ scope: 'local' });
            window.location.assign(signInPath);
          }}
        >
          {t('reauthButton')}
        </Button>
      )}
      {!editing && !removing && (
        <>
          <Button variant="secondary" onClick={() => setEditing(true)}>
            {t(address ? 'change' : 'link')}
          </Button>
          {address && (
            <Button variant="plain" onClick={() => setRemoving(true)}>
              {t('unlink')}
            </Button>
          )}
        </>
      )}
      {(editing || removing) && (
        <>
          <p>{t('changeInfo')}</p>
          {hasTotp && (
            <CodeField
              label={t('appCode')}
              value={code}
              maxLength={6}
              inputMode="numeric"
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
            />
          )}
          {editing && (
            <WalletPicker
              projectId={projectId}
              disabled={busy || (hasTotp && code.length !== 6)}
              onConnect={(wallet) => change(wallet)}
              onError={() => setError('authError')}
            />
          )}
          {removing && (
            <Button
              busy={busy}
              disabled={hasTotp && code.length !== 6}
              onClick={() => void change()}
            >
              {t('confirmUnlink')}
            </Button>
          )}
          <Button
            variant="plain"
            onClick={() => {
              setEditing(false);
              setRemoving(false);
              setCode('');
            }}
            disabled={busy}
          >
            {t('back')}
          </Button>
        </>
      )}
    </section>
  );
}
