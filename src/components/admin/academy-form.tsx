'use client';

import { Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { SelectField, TextAreaField, TextField } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import {
  unlockLevels,
  videoFor,
  type AcademyKind,
  type AcademyLink,
  type AdminAcademyItem,
} from '@/lib/academy';
import { adminErrorKey, type AdminErrorKey } from '@/lib/admin/trades';
import { supabaseBrowser } from '@/lib/supabase/browser';
import type { Json } from '@/types/database';

const HTTPS = /^https:\/\/[^\s<>"']{4,500}$/;
const MAX_LINKS = 10;

type Field =
  | 'title_ar'
  | 'title_en'
  | 'description_ar'
  | 'description_en'
  | 'summary_ar'
  | 'summary_en'
  | 'video_url'
  | 'duration_minutes'
  | 'unlock_level'
  | 'unlock_after_path';

function read(item: AdminAcademyItem | undefined, field: Field): string {
  const value = (item as Record<string, unknown> | undefined)?.[field];
  return value === null || value === undefined ? '' : String(value);
}

/**
 * Creates an item under its parent, or changes one. The database checks every rule again;
 * the form explains them.
 */
export function AcademyItemForm({
  kind,
  item,
  parentId,
  otherPaths,
}: {
  kind: AcademyKind;
  item?: AdminAcademyItem;
  parentId?: number;
  /** For a path: the paths it can follow. */
  otherPaths: { id: number; title: string }[];
}) {
  const t = useTranslations('admin.academy.form');
  const errorsT = useTranslations('admin.errors');
  const router = useRouter();
  const [requestId] = useState(() => crypto.randomUUID());
  const [values, setValues] = useState<Record<Field, string>>(() => {
    const fields: Field[] = [
      'title_ar',
      'title_en',
      'description_ar',
      'description_en',
      'summary_ar',
      'summary_en',
      'video_url',
      'duration_minutes',
      'unlock_level',
      'unlock_after_path',
    ];
    return Object.fromEntries(fields.map((field) => [field, read(item, field)])) as Record<
      Field,
      string
    >;
  });
  const [links, setLinks] = useState<AcademyLink[]>(item && 'links' in item ? item.links : []);
  const [problems, setProblems] = useState<Partial<Record<Field | 'links', true>>>({});
  const [error, setError] = useState<{ key: AdminErrorKey; detail?: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const set = (field: Field) => (event: { target: { value: string } }) =>
    setValues((current) => ({ ...current, [field]: event.target.value }));
  const setLink = (index: number, field: keyof AcademyLink, value: string) =>
    setLinks((current) =>
      current.map((link, at) => (at === index ? { ...link, [field]: value } : link)),
    );

  function check() {
    const found: Partial<Record<Field | 'links', true>> = {};
    if (values.title_ar.trim().length < 3) found.title_ar = true;
    if (values.title_en.trim().length < 3) found.title_en = true;
    if (kind === 'lesson') {
      const url = values.video_url.trim();
      if (url && (!HTTPS.test(url) || !videoFor(url))) found.video_url = true;
      const minutes = values.duration_minutes.trim();
      if (minutes && !(/^[0-9]{1,3}$/.test(minutes) && +minutes >= 1 && +minutes <= 600))
        found.duration_minutes = true;
      if (
        links.some(
          (link) =>
            link.title_ar.trim().length < 2 ||
            link.title_en.trim().length < 2 ||
            !HTTPS.test(link.url.trim()),
        )
      )
        found.links = true;
    }
    return found;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = check();
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    setError(null);
    const body: Record<string, unknown> = { title_ar: values.title_ar, title_en: values.title_en };
    if (kind === 'path' || kind === 'course') {
      body.description_ar = values.description_ar;
      body.description_en = values.description_en;
    }
    if (kind === 'path') {
      body.unlock_level = values.unlock_level;
      body.unlock_after_path = values.unlock_after_path;
    }
    if (kind === 'lesson') {
      body.summary_ar = values.summary_ar;
      body.summary_en = values.summary_en;
      body.video_url = values.video_url.trim();
      body.duration_minutes = values.duration_minutes.trim();
      body.links = links.map((link) => ({
        title_ar: link.title_ar.trim(),
        title_en: link.title_en.trim(),
        url: link.url.trim(),
      }));
    }
    const { error: failed } = await supabaseBrowser().rpc('admin_save_academy_item', {
      p_kind: kind,
      // A new item has no id, and a changed one keeps its parent: the database reads null.
      p_id: (item?.id ?? null) as number,
      p_parent_id: (item ? null : (parentId ?? null)) as number,
      p_item: body as Json,
      p_request_id: requestId,
    });
    if (failed) {
      setBusy(false);
      setError({ key: adminErrorKey(failed), ...(failed.message && { detail: failed.message }) });
      return;
    }
    router.push('/admin/academy');
    router.refresh();
  }

  const problem = (field: Field | 'links', message: string) =>
    problems[field] ? { error: message } : {};

  return (
    <form className="flex flex-col gap-5" onSubmit={submit} noValidate>
      {error && (
        <Notice kind="error" title={errorsT(error.key)}>
          {error.key === 'invalid' && error.detail && <bdi dir="ltr">{error.detail}</bdi>}
        </Notice>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label={t('titleAr')}
          dir="rtl"
          maxLength={120}
          value={values.title_ar}
          onChange={set('title_ar')}
          {...problem('title_ar', t('titleError'))}
        />
        <TextField
          label={t('titleEn')}
          dir="ltr"
          maxLength={120}
          value={values.title_en}
          onChange={set('title_en')}
          {...problem('title_en', t('titleError'))}
        />
        {(kind === 'path' || kind === 'course') && (
          <>
            <TextAreaField
              label={t('descriptionAr')}
              dir="rtl"
              maxLength={1000}
              value={values.description_ar}
              onChange={set('description_ar')}
            />
            <TextAreaField
              label={t('descriptionEn')}
              dir="ltr"
              maxLength={1000}
              value={values.description_en}
              onChange={set('description_en')}
            />
          </>
        )}
      </div>

      {kind === 'path' && (
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label={t('unlockLevel')}
            hint={t('unlockHint')}
            value={values.unlock_level}
            onChange={set('unlock_level')}
          >
            <option value="">{t('unlockFree')}</option>
            {unlockLevels.map((level) => (
              <option key={level} value={level}>
                {t(`levels.${level}`)}
              </option>
            ))}
          </SelectField>
          <SelectField
            label={t('unlockAfter')}
            value={values.unlock_after_path}
            onChange={set('unlock_after_path')}
          >
            <option value="">{t('unlockAfterNone')}</option>
            {otherPaths.map((path) => (
              <option key={path.id} value={String(path.id)}>
                {path.title}
              </option>
            ))}
          </SelectField>
        </div>
      )}

      {kind === 'lesson' && (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label={t('videoUrl')}
              hint={t('videoHint')}
              dir="ltr"
              inputMode="url"
              maxLength={500}
              value={values.video_url}
              onChange={set('video_url')}
              {...problem('video_url', t('videoError'))}
            />
            <TextField
              label={t('minutes')}
              dir="ltr"
              inputMode="numeric"
              maxLength={3}
              value={values.duration_minutes}
              onChange={set('duration_minutes')}
              {...problem('duration_minutes', t('minutesError'))}
            />
            <TextAreaField
              label={t('summaryAr')}
              hint={t('summaryHint')}
              dir="rtl"
              rows={8}
              maxLength={10000}
              value={values.summary_ar}
              onChange={set('summary_ar')}
            />
            <TextAreaField
              label={t('summaryEn')}
              dir="ltr"
              rows={8}
              maxLength={10000}
              value={values.summary_en}
              onChange={set('summary_en')}
            />
          </div>

          <fieldset className="flex flex-col gap-3">
            <legend className="font-semibold">{t('links')}</legend>
            <p className="text-muted-foreground">{t('linksHint')}</p>
            {problems.links && <Notice kind="error" title={t('linksError')} />}
            {links.map((link, index) => (
              <div
                key={index}
                className="grid gap-3 rounded-xl bg-muted/50 p-3 sm:grid-cols-3"
                data-testid="lesson-link"
              >
                <TextField
                  label={t('linkTitleAr')}
                  dir="rtl"
                  maxLength={120}
                  value={link.title_ar}
                  onChange={(event) => setLink(index, 'title_ar', event.target.value)}
                />
                <TextField
                  label={t('linkTitleEn')}
                  dir="ltr"
                  maxLength={120}
                  value={link.title_en}
                  onChange={(event) => setLink(index, 'title_en', event.target.value)}
                />
                <TextField
                  label={t('linkUrl')}
                  dir="ltr"
                  inputMode="url"
                  maxLength={500}
                  value={link.url}
                  onChange={(event) => setLink(index, 'url', event.target.value)}
                />
                <Button
                  variant="plain"
                  className="self-start"
                  onClick={() => setLinks((current) => current.filter((_, at) => at !== index))}
                >
                  <Trash2 aria-hidden="true" className="size-5 shrink-0" />
                  {t('removeLink')}
                </Button>
              </div>
            ))}
            {links.length < MAX_LINKS && (
              <Button
                variant="secondary"
                className="self-start"
                onClick={() =>
                  setLinks((current) => [...current, { title_ar: '', title_en: '', url: '' }])
                }
              >
                <Plus aria-hidden="true" className="size-5 shrink-0" />
                {t('addLink')}
              </Button>
            )}
          </fieldset>
        </>
      )}

      <Button type="submit" busy={busy} className="self-start">
        {item ? t('save') : t('create')}
      </Button>
    </form>
  );
}
