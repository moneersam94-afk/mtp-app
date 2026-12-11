'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { useRouter } from '@/i18n/navigation';
import type { CertificateNameKind } from '@/lib/academy';
import { supabaseBrowser } from '@/lib/supabase/browser';

/**
 * Claims a finished path's certificate. The subscriber picks the name it carries: the
 * username, or the name their identity check approved. Anyone with the link sees it, and it
 * cannot be changed afterwards, so the form says both before the button.
 */
export function ClaimCertificate({
  pathId,
  username,
  verifiedName,
}: {
  pathId: number;
  username: string | null;
  verifiedName: string | null;
}) {
  const t = useTranslations('academy.certificates');
  const router = useRouter();
  const [kind, setKind] = useState<CertificateNameKind | null>(
    username ? 'username' : verifiedName ? 'verified' : null,
  );
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const choices = [
    { value: 'username' as const, name: username, missing: t('noUsername') },
    { value: 'verified' as const, name: verifiedName, missing: t('notVerified') },
  ];

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!kind) return;
    setBusy(true);
    setFailed(false);
    const { error } = await supabaseBrowser().rpc('claim_academy_certificate', {
      p_path_id: pathId,
      p_name_kind: kind,
    });
    setBusy(false);
    if (error) return setFailed(true);
    router.refresh();
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-semibold">{t('nameQuestion')}</legend>
        {choices.map((choice) => (
          <label
            key={choice.value}
            className="flex min-h-12 items-center gap-3 rounded-xl bg-muted/50 px-4 py-2 has-checked:bg-tint/15 has-disabled:opacity-60"
          >
            <input
              type="radio"
              name={`certificate-name-${pathId}`}
              className="size-5 shrink-0 accent-tint"
              disabled={!choice.name}
              checked={kind === choice.value}
              onChange={() => setKind(choice.value)}
            />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-semibold">{t(`kinds.${choice.value}`)}</span>
              <span className="text-sm break-words text-muted-foreground">
                {choice.name ? <bdi>{choice.name}</bdi> : choice.missing}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="text-sm text-muted-foreground">{t('nameNote')}</p>
      {failed && <Notice kind="error" title={t('claimFailed')} />}
      <Button type="submit" busy={busy} disabled={!kind} className="self-start">
        {t('claim')}
      </Button>
    </form>
  );
}
