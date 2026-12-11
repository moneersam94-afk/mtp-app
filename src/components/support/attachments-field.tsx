'use client';

import { FileText, ImageIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { TextField } from '@/components/ui/field';
import { ACCEPTED_FILES, attachmentPath, fileSize, type FileProblem } from '@/lib/support';
import { supabaseBrowser } from '@/lib/supabase/browser';

/** Uploads the files into a new folder of the private bucket; null if one was refused. */
export async function uploadAttachments(userId: string, files: File[]): Promise<string | null> {
  const folder = crypto.randomUUID();
  const storage = supabaseBrowser().storage.from('support-attachments');
  for (const file of files) {
    const { error } = await storage.upload(
      attachmentPath(userId, folder, crypto.randomUUID(), file.type),
      file,
      { contentType: file.type, upsert: false },
    );
    if (error) return null;
  }
  return folder;
}

/** Pictures or PDFs to send with a message, listed once chosen. */
export function AttachmentsField({
  files,
  onChange,
  limit,
  problem,
  inputKey,
}: {
  files: File[];
  onChange: (files: File[]) => void;
  limit: number;
  problem: FileProblem | null;
  /** Changes after sending, so the browser forgets the files it held. */
  inputKey: number;
}) {
  const t = useTranslations('support.files');
  if (limit < 1) return null;
  return (
    <div className="flex flex-col gap-2">
      <TextField
        key={inputKey}
        type="file"
        multiple
        accept={ACCEPTED_FILES}
        label={t('label')}
        hint={t('hint', { count: limit })}
        data-testid="support-files"
        onChange={(event) => onChange(Array.from(event.target.files ?? []))}
        {...(problem && { error: t(`problems.${problem}`, { count: limit }) })}
      />
      {files.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
          {files.map((file, index) => (
            <li key={`${file.name}-${index}`} className="flex items-center gap-2">
              {file.type === 'application/pdf' ? (
                <FileText aria-hidden="true" className="size-4 shrink-0" />
              ) : (
                <ImageIcon aria-hidden="true" className="size-4 shrink-0" />
              )}
              <bdi className="min-w-0 truncate">{file.name}</bdi>
              <bdi dir="ltr" className="shrink-0 tabular-nums">
                {fileSize(file.size)}
              </bdi>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
