'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice, Tag } from '@/components/ui/display';
import { TextAreaField, TextField } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import {
  adminSupportErrorKey,
  CANNED_TITLE_MAX,
  cleanCanned,
  type AdminSupportErrorKey,
} from '@/lib/admin/support';
import { BODY_MAX } from '@/lib/support';
import { supabaseBrowser } from '@/lib/supabase/browser';
import type { Database } from '@/types/database';

type Canned = Database['public']['Functions']['admin_list_support_replies']['Returns'][number];
type Fields = { titleAr: string; titleEn: string; bodyAr: string; bodyEn: string };
type Outcome =
  { kind: 'done'; key: 'saved' | 'deleted' } | { kind: 'error'; key: AdminSupportErrorKey };

// A canned reply's text is named "body" by the database, like a message.
const cannedErrorKey = (error: { code?: string; hint?: string | null }): AdminSupportErrorKey => {
  const key = adminSupportErrorKey(error);
  return key === 'body' ? 'text' : key;
};

const empty: Fields = { titleAr: '', titleEn: '', bodyAr: '', bodyEn: '' };

const fieldsOf = (reply: Canned): Fields => ({
  titleAr: reply.title_ar ?? '',
  titleEn: reply.title_en ?? '',
  bodyAr: reply.body_ar ?? '',
  bodyEn: reply.body_en ?? '',
});

/** Which translations a canned reply still lacks, flagged to the admin (CLAUDE.md §6). */
export function MissingTags({ reply }: { reply: Canned }) {
  const t = useTranslations('admin.support.canned');
  const missingAr = !reply.title_ar || !reply.body_ar;
  const missingEn = !reply.title_en || !reply.body_en;
  return (
    <>
      {missingAr && <Tag>{t('missingAr')}</Tag>}
      {missingEn && <Tag>{t('missingEn')}</Tag>}
    </>
  );
}

/** A canned reply's two titles and texts; saving a new one, or editing one. */
export function CannedForm({ reply, onDone }: { reply?: Canned; onDone?: () => void }) {
  const t = useTranslations('admin.support');
  const router = useRouter();
  const [fields, setFields] = useState<Fields>(reply ? fieldsOf(reply) : empty);
  const [problems, setProblems] = useState<{ title?: true; text?: true }>({});
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [confirming, setConfirming] = useState(false);
  const set = (key: keyof Fields) => (value: string) =>
    setFields((current) => ({ ...current, [key]: value }));

  async function save(event: FormEvent) {
    event.preventDefault();
    const titleAr = cleanCanned(fields.titleAr);
    const titleEn = cleanCanned(fields.titleEn);
    const bodyAr = cleanCanned(fields.bodyAr);
    const bodyEn = cleanCanned(fields.bodyEn);
    const found = {
      ...(!titleAr && !titleEn && { title: true as const }),
      ...(!bodyAr && !bodyEn && { text: true as const }),
    };
    setProblems(found);
    setOutcome(null);
    if (found.title || found.text) return;

    setBusy('save');
    const { error } = await supabaseBrowser().rpc('admin_save_support_reply', {
      p_id: (reply?.id ?? null) as unknown as number,
      p_title_ar: titleAr as string,
      p_title_en: titleEn as string,
      p_body_ar: bodyAr as string,
      p_body_en: bodyEn as string,
    });
    setBusy(null);
    if (error) {
      setOutcome({ kind: 'error', key: cannedErrorKey(error) });
      return;
    }
    setOutcome({ kind: 'done', key: 'saved' });
    if (!reply) setFields(empty);
    router.refresh();
    onDone?.();
  }

  async function remove() {
    if (!reply) return;
    setBusy('delete');
    const { error } = await supabaseBrowser().rpc('admin_delete_support_reply', { p_id: reply.id });
    setBusy(null);
    if (error) {
      setOutcome({ kind: 'error', key: cannedErrorKey(error) });
      return;
    }
    router.refresh();
    onDone?.();
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={save}
      noValidate
      data-testid="admin-canned-form"
    >
      <div className="grid gap-4 md:grid-cols-2">
        <TextField
          label={t('canned.titleAr')}
          dir="rtl"
          lang="ar"
          maxLength={CANNED_TITLE_MAX}
          value={fields.titleAr}
          onChange={(event) => set('titleAr')(event.target.value)}
          data-testid="canned-title-ar"
          {...(problems.title && { error: t('errors.title') })}
        />
        <TextField
          label={t('canned.titleEn')}
          dir="ltr"
          lang="en"
          maxLength={CANNED_TITLE_MAX}
          value={fields.titleEn}
          onChange={(event) => set('titleEn')(event.target.value)}
          data-testid="canned-title-en"
        />
        <TextAreaField
          label={t('canned.bodyAr')}
          dir="rtl"
          lang="ar"
          rows={5}
          maxLength={BODY_MAX}
          value={fields.bodyAr}
          onChange={(event) => set('bodyAr')(event.target.value)}
          data-testid="canned-body-ar"
          {...(problems.text && { error: t('errors.text') })}
        />
        <TextAreaField
          label={t('canned.bodyEn')}
          dir="ltr"
          lang="en"
          rows={5}
          maxLength={BODY_MAX}
          value={fields.bodyEn}
          onChange={(event) => set('bodyEn')(event.target.value)}
          data-testid="canned-body-en"
        />
      </div>
      {outcome?.kind === 'done' && <Notice title={t(`canned.${outcome.key}`)} />}
      {outcome?.kind === 'error' && <Notice kind="error" title={t(`errors.${outcome.key}`)} />}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="submit"
          busy={busy === 'save'}
          disabled={busy !== null}
          data-testid="canned-save"
        >
          {t('canned.save')}
        </Button>
        {reply && onDone && (
          <Button type="button" variant="secondary" disabled={busy !== null} onClick={onDone}>
            {t('canned.cancel')}
          </Button>
        )}
        {reply &&
          (confirming ? (
            <Button
              type="button"
              variant="destructive"
              busy={busy === 'delete'}
              disabled={busy !== null}
              onClick={() => void remove()}
              data-testid="canned-confirm-delete"
            >
              {t('canned.confirmDelete')}
            </Button>
          ) : (
            <Button
              type="button"
              variant="plain"
              disabled={busy !== null}
              onClick={() => setConfirming(true)}
              data-testid="canned-delete"
            >
              {t('canned.delete')}
            </Button>
          ))}
      </div>
      {confirming && <p className="text-sm text-muted-foreground">{t('canned.deleteHint')}</p>}
    </form>
  );
}

/** One canned reply: its titles and texts, and an edit form when asked. */
export function CannedItem({ reply, updated }: { reply: Canned; updated: React.ReactNode }) {
  const t = useTranslations('admin.support.canned');
  const [editing, setEditing] = useState(false);
  return (
    <li className="flex flex-col gap-3 rounded-xl bg-card p-4" data-testid="admin-canned-item">
      {editing ? (
        <CannedForm reply={reply} onDone={() => setEditing(false)} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold wrap-anywhere">
              {reply.title_ar ?? reply.title_en}
            </h2>
            <MissingTags reply={reply} />
          </div>
          {reply.title_ar && reply.title_en && (
            <p className="font-semibold text-muted-foreground" dir="ltr" lang="en">
              {reply.title_en}
            </p>
          )}
          <div className="grid gap-3 md:grid-cols-2">
            {reply.body_ar && (
              <p className="wrap-anywhere whitespace-pre-line" dir="rtl" lang="ar">
                {reply.body_ar}
              </p>
            )}
            {reply.body_en && (
              <p className="wrap-anywhere whitespace-pre-line" dir="ltr" lang="en">
                {reply.body_en}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">
              {t('updated')} {updated}
            </p>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setEditing(true)}
              data-testid="canned-edit"
            >
              {t('edit')}
            </Button>
          </div>
        </>
      )}
    </li>
  );
}
