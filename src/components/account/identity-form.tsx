'use client';

import { CircleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { ChoiceGroup, CodeField, Radio, SelectField, TextField } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import {
  acceptedTypes,
  birthDateFrom,
  checkFile,
  cleanName,
  DOCUMENT_TYPES,
  isBirthDate,
  kycErrorKey,
  neededFiles,
  normalizeIdNumber,
  objectPath,
  type DocumentType,
  type FileKind,
  type FileProblem,
  type KycErrorKey,
} from '@/lib/kyc';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { useReady } from '@/lib/use-ready';

type Files = Partial<Record<FileKind, File>>;
type Problems = Partial<
  Record<'name' | 'birthDate' | 'country' | 'idNumber', true> & Record<FileKind, FileProblem>
>;

/** The files of one attempt, once uploaded. Sent again only if a file changed. */
type Uploaded = { folder: string; files: Files; type: DocumentType };

const sameFiles = (a: Files, b: Files, kinds: FileKind[]) => kinds.every((k) => a[k] === b[k]);

/**
 * The documents and the typed data. The files go straight to the private bucket (the user
 * cannot read them back), then the database checks everything again and records the
 * submission (supabase/migrations/..._kyc.sql).
 */
export function IdentityForm({
  userId,
  today,
  countries,
}: {
  userId: string;
  today: string;
  /** Named and sorted on the server, so the browser shows the same list it rendered. */
  countries: { code: string; name: string }[];
}) {
  const t = useTranslations('identity.form');
  const router = useRouter();
  const ready = useReady();
  const [type, setType] = useState<DocumentType>('national_id');
  const [name, setName] = useState('');
  const [birth, setBirth] = useState({ day: '', month: '', year: '' });
  const [country, setCountry] = useState('');
  const [idNumber, setIdNumber] = useState('');
  const [files, setFiles] = useState<Files>({});
  const [problems, setProblems] = useState<Problems>({});
  const [refused, setRefused] = useState<KycErrorKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const uploaded = useRef<Uploaded | null>(null);
  const kinds = neededFiles(type);
  const birthDate = birthDateFrom(birth.day, birth.month, birth.year) ?? '';

  function check(): Problems {
    const found: Problems = {};
    if (!cleanName(name)) found.name = true;
    if (!isBirthDate(birthDate, today)) found.birthDate = true;
    if (!country) found.country = true;
    if (!normalizeIdNumber(idNumber)) found.idNumber = true;
    for (const kind of kinds) {
      const problem = checkFile(kind, files[kind] ?? null);
      if (problem) found[kind] = problem;
    }
    return found;
  }

  /** Uploads the files into a new folder, unless this exact set is already up. */
  async function upload(): Promise<string | null> {
    const done = uploaded.current;
    if (done && done.type === type && sameFiles(done.files, files, kinds)) return done.folder;
    const folder = crypto.randomUUID();
    const storage = supabaseBrowser().storage.from('kyc-documents');
    for (const kind of kinds) {
      const file = files[kind] as File;
      const { error } = await storage.upload(objectPath(userId, folder, kind, file.type), file, {
        contentType: file.type,
        upsert: false,
      });
      if (error) return null;
    }
    uploaded.current = { folder, files: { ...files }, type };
    return folder;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = check();
    setProblems(found);
    setRefused(null);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    const folder = await upload();
    if (!folder) {
      setBusy(false);
      setRefused('upload');
      return;
    }
    const { error } = await supabaseBrowser().rpc('submit_kyc', {
      p_folder: folder,
      p_document_type: type,
      p_full_name: cleanName(name) as string,
      p_birth_date: birthDate,
      p_country: country,
      p_id_number: normalizeIdNumber(idNumber) as string,
      p_request_id: requestId,
    });
    setBusy(false);
    if (error) {
      const key = kycErrorKey(error);
      // The files were refused as a set: the next attempt uploads them again.
      if (key === 'files') uploaded.current = null;
      setRefused(key);
      return;
    }
    setRequestId(crypto.randomUUID());
    router.refresh();
  }

  const fileError = (kind: FileKind) => {
    const problem = problems[kind];
    return problem ? { error: t(`fileErrors.${problem}`) } : {};
  };

  return (
    <form onSubmit={submit} noValidate data-testid="identity-form">
      <fieldset className="flex min-w-0 flex-col gap-6" disabled={!ready}>
        <section className="flex flex-col gap-3 rounded-xl bg-card p-4">
          <ChoiceGroup legend={t('documentType')}>
            {DOCUMENT_TYPES.map((value) => (
              <Radio
                key={value}
                name="document-type"
                value={value}
                label={t(`documentTypes.${value}`)}
                checked={type === value}
                onChange={() => setType(value)}
              />
            ))}
          </ChoiceGroup>
        </section>

        <section className="flex flex-col gap-4 rounded-xl bg-card p-4">
          <h2 className="text-lg font-semibold">{t('details')}</h2>
          <TextField
            label={t('fullName')}
            hint={t('fullNameHint')}
            autoComplete="name"
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
            {...(problems.name && { error: t('errors.full_name') })}
          />
          <BirthDateFields
            value={birth}
            onChange={setBirth}
            error={problems.birthDate ? t('errors.birth_date') : null}
          />
          <SelectField
            label={t('country')}
            autoComplete="country"
            value={country}
            onChange={(event) => setCountry(event.target.value)}
            {...(problems.country && { error: t('errors.country') })}
          >
            <option value="">{t('countryPick')}</option>
            {countries.map((option) => (
              <option key={option.code} value={option.code}>
                {option.name}
              </option>
            ))}
          </SelectField>
          <CodeField
            label={t('idNumber')}
            hint={t('idNumberHint')}
            maxLength={40}
            value={idNumber}
            onChange={(event) => setIdNumber(event.target.value)}
            {...(problems.idNumber && { error: t('errors.id_number') })}
          />
        </section>

        <section className="flex flex-col gap-4 rounded-xl bg-card p-4">
          <div className="flex flex-col gap-1">
            <h2 className="text-lg font-semibold">{t('files')}</h2>
            <p className="text-sm text-muted-foreground">{t('filesHint')}</p>
          </div>
          {kinds.map((kind) => (
            <TextField
              key={kind}
              type="file"
              accept={acceptedTypes(kind)}
              label={t(`fileKinds.${kind}`)}
              hint={t(kind === 'selfie' ? 'selfieHint' : 'documentFileHint')}
              data-testid={`identity-file-${kind}`}
              onChange={(event) => {
                const file = event.target.files?.[0];
                setFiles((current) => {
                  const next = { ...current };
                  if (file) next[kind] = file;
                  else delete next[kind];
                  return next;
                });
              }}
              {...fileError(kind)}
            />
          ))}
        </section>

        <p className="text-sm text-muted-foreground">{t('privacy')}</p>
        {refused && <Notice kind="error" title={t(`errors.${refused}`)} />}
        <div>
          <Button type="submit" busy={busy} data-testid="identity-submit">
            {t('submit')}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}

type BirthParts = { day: string; month: string; year: string };

/**
 * A date of birth as three short fields, which people type faster than they scroll a
 * calendar, and which the keyboard moves through one field at a time.
 */
function BirthDateFields({
  value,
  onChange,
  error,
}: {
  value: BirthParts;
  onChange: (value: BirthParts) => void;
  error: string | null;
}) {
  const t = useTranslations('identity.form');
  const id = useId();
  const part = (key: keyof BirthParts, autoComplete: string, maxLength: number) => ({
    inputMode: 'numeric' as const,
    autoComplete,
    maxLength,
    value: value[key],
    onChange: (event: { target: { value: string } }) =>
      onChange({ ...value, [key]: event.target.value }),
    ...(error && { 'aria-invalid': true as const }),
  });

  return (
    <fieldset
      className="flex min-w-0 flex-col gap-1"
      aria-describedby={[`${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ')}
    >
      <legend className="font-semibold">{t('birthDate')}</legend>
      <p id={`${id}-hint`} className="text-sm text-muted-foreground">
        {t('birthDateHint')}
      </p>
      <div className="flex flex-wrap gap-3">
        <CodeField label={t('birthDay')} className="w-20" {...part('day', 'bday-day', 2)} />
        <CodeField label={t('birthMonth')} className="w-20" {...part('month', 'bday-month', 2)} />
        <CodeField label={t('birthYear')} className="w-28" {...part('year', 'bday-year', 4)} />
      </div>
      {error && (
        <p id={`${id}-error`} className="flex items-start gap-1 text-sm text-destructive">
          <CircleAlert aria-hidden="true" className="mt-1 size-4 shrink-0" />
          <span>{error}</span>
        </p>
      )}
    </fieldset>
  );
}
