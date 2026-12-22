'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { ChoiceGroup, Radio, SelectField, TextAreaField, TextField } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import {
  BODY_MAX,
  checkFiles,
  cleanBody,
  cleanSubject,
  SUBJECT_MAX,
  SUPPORT_CATEGORIES,
  supportErrorKey,
  type FileProblem,
  type SupportCategory,
  type SupportErrorKey,
} from '@/lib/support';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { AttachmentsField, uploadAttachments } from './attachments-field';
import type { DisputePosition, DisputeTrade } from './types';

type Problems = Partial<Record<'subject' | 'body' | 'trade' | 'house_position', true>> & {
  files?: FileProblem;
};

/**
 * A new ticket: what it is about, a subject, the message and any files. The files go to
 * the private bucket first; the database then checks everything again and opens the ticket.
 */
export function NewTicketForm({
  userId,
  filesLimit,
  trades,
  positions,
  positionsUnavailable,
  initial,
}: {
  userId: string;
  filesLimit: number;
  trades: DisputeTrade[];
  positions: DisputePosition[];
  positionsUnavailable: boolean;
  initial: { category: SupportCategory; subject: string; position: number | null };
}) {
  const t = useTranslations('support.new');
  const tc = useTranslations('support.categories');
  const te = useTranslations('support.errors');
  const tf = useTranslations('support.files');
  const router = useRouter();
  const [category, setCategory] = useState<SupportCategory>(initial.category);
  const [subject, setSubject] = useState(initial.subject);
  const [body, setBody] = useState('');
  const [trade, setTrade] = useState('');
  const [position, setPosition] = useState(
    initial.position === null ? '' : String(initial.position),
  );
  const [files, setFiles] = useState<File[]>([]);
  const [problems, setProblems] = useState<Problems>({});
  const [refused, setRefused] = useState<SupportErrorKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found: Problems = {};
    const cleanedSubject = cleanSubject(subject);
    const cleanedBody = cleanBody(body);
    if (!cleanedSubject) found.subject = true;
    if (!cleanedBody) found.body = true;
    if (category === 'trade_dispute' && !trade) found.trade = true;
    if (
      category === 'house_trade_dispute' &&
      !positions.some((item) => String(item.id) === position)
    ) {
      found.house_position = true;
    }
    const fileProblem = checkFiles(files, filesLimit);
    if (fileProblem) found.files = fileProblem;
    setProblems(found);
    setRefused(null);
    if (Object.keys(found).length > 0) return;

    setBusy(true);
    const folder = files.length > 0 ? await uploadAttachments(userId, files) : null;
    if (files.length > 0 && !folder) {
      setBusy(false);
      setRefused('upload');
      return;
    }
    const supabase = supabaseBrowser();
    const common = {
      p_subject: cleanedSubject as string,
      p_body: cleanedBody as string,
      p_folder: (folder ?? null) as unknown as string,
      p_request_id: requestId,
    };
    const { data, error } =
      category === 'house_trade_dispute'
        ? await supabase.rpc('open_house_support_ticket', {
            ...common,
            p_house_position_id: Number(position),
          })
        : await supabase.rpc('open_support_ticket', {
            ...common,
            p_category: category,
            p_trade_id: category === 'trade_dispute' ? Number(trade) : (null as unknown as number),
          });
    if (error || typeof data !== 'number') {
      setBusy(false);
      setRefused(supportErrorKey(error));
      return;
    }
    router.push(`/account/support/${data}`);
  }

  return (
    <form className="flex flex-col gap-6" onSubmit={submit} noValidate data-testid="support-new">
      <section className="flex flex-col gap-3 rounded-2xl bg-card p-5">
        <ChoiceGroup legend={t('category')}>
          {SUPPORT_CATEGORIES.map((value) => (
            <Radio
              key={value}
              name="support-category"
              value={value}
              label={tc(value)}
              checked={category === value}
              onChange={() => setCategory(value)}
            />
          ))}
        </ChoiceGroup>
        {category === 'house_trade_dispute' &&
          (positionsUnavailable ? (
            <Notice kind="error" title={t('positionsUnavailable')} />
          ) : positions.length === 0 ? (
            <Notice title={t('noPositions')} />
          ) : (
            <SelectField
              label={t('position')}
              hint={t('positionHint')}
              value={position}
              onChange={(event) => setPosition(event.target.value)}
              data-testid="support-house-position"
              {...(problems.house_position && { error: te('house_position') })}
            >
              <option value="">{t('positionPick')}</option>
              {positions.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.symbol} · #{item.id} · {item.opened_at.slice(0, 10)}
                </option>
              ))}
            </SelectField>
          ))}
        {category === 'trade_dispute' &&
          (trades.length === 0 ? (
            <Notice title={t('noTrades')} />
          ) : (
            <SelectField
              label={t('trade')}
              hint={t('tradeHint')}
              value={trade}
              onChange={(event) => setTrade(event.target.value)}
              data-testid="support-trade"
              {...(problems.trade && { error: te('trade') })}
            >
              <option value="">{t('tradePick')}</option>
              {trades.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </SelectField>
          ))}
      </section>

      <section className="flex flex-col gap-4 rounded-2xl bg-card p-5">
        <TextField
          label={t('subject')}
          maxLength={SUBJECT_MAX}
          value={subject}
          onChange={(event) => setSubject(event.target.value)}
          data-testid="support-subject"
          {...(problems.subject && { error: te('subject') })}
        />
        <TextAreaField
          label={t('body')}
          hint={t('bodyHint')}
          rows={6}
          maxLength={BODY_MAX}
          value={body}
          onChange={(event) => setBody(event.target.value)}
          data-testid="support-body"
          {...(problems.body && { error: te('body') })}
        />
        <AttachmentsField
          files={files}
          onChange={setFiles}
          limit={filesLimit}
          label={tf('label')}
          hint={tf('hint', { count: filesLimit, countText: String(filesLimit) })}
          error={problems.files ? tf(`problems.${problems.files}`, { count: filesLimit }) : null}
          inputKey={0}
        />
      </section>

      <p className="text-sm text-muted-foreground">{t('privacy')}</p>
      {refused && <Notice kind="error" title={te(refused)} />}
      <div>
        <Button
          type="submit"
          busy={busy}
          disabled={
            category === 'house_trade_dispute' && (positionsUnavailable || positions.length === 0)
          }
          data-testid="support-send"
        >
          {t('send')}
        </Button>
      </div>
    </form>
  );
}
