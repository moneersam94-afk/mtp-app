'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { verifyAppCode } from '@/components/auth/verify-app-code';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { contactsCsv, contactsFileName, readContacts } from '@/lib/admin/contacts';
import { subscriberErrorKey } from '@/lib/admin/subscribers';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { AppCodeField, SIX_DIGITS } from './trade-actions';

type Problem = 'freshCode' | 'generic' | 'wrongAppCode' | 'tooMany';

function download(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * Downloads every confirmed email with its language (CLAUDE.md §4c). A fresh code each time;
 * the file is built here from the database's answer and never stored on the server.
 */
export function ContactsExport() {
  const t = useTranslations('admin.subscribers');
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [count, setCount] = useState<number | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setCodeError(!SIX_DIGITS.test(code));
    if (!SIX_DIGITS.test(code)) return;
    setBusy(true);
    setProblem(null);
    setCount(null);
    const verified = await verifyAppCode(supabaseBrowser(), code);
    setCode('');
    if (verified !== 'ok') {
      setBusy(false);
      setProblem(verified === 'too-many' ? 'tooMany' : 'wrongAppCode');
      return;
    }
    const { data, error } = await supabaseBrowser().rpc('admin_export_contacts');
    setBusy(false);
    const contacts = error ? null : readContacts(data);
    if (!contacts) {
      setProblem(subscriberErrorKey(error) === 'freshCode' ? 'freshCode' : 'generic');
      return;
    }
    download(contactsCsv(contacts), contactsFileName(new Date()));
    setCount(contacts.length);
  }

  return (
    <section className="flex flex-col gap-3 rounded-xl bg-card p-4" data-testid="contacts-export">
      <div className="flex flex-col gap-1">
        <h2 className="font-semibold">{t('contacts.title')}</h2>
        <p className="text-sm text-muted-foreground">{t('contacts.intro')}</p>
      </div>
      {count !== null && <Notice title={t('contacts.done', { count })} />}
      {problem && <Notice kind="error" title={t(`errors.${problem}`)} />}
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <AppCodeField value={code} onChange={setCode} error={codeError} />
        </div>
        <Button type="submit" disabled={busy}>
          {t('contacts.download')}
        </Button>
      </form>
    </section>
  );
}
