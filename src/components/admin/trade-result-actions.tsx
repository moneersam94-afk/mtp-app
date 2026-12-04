'use client';

import { useTranslations } from 'next-intl';
import { useRef, useState, type FormEvent } from 'react';

import { ResultLines, type ResultLine } from '@/components/admin/result-lines';
import {
  AppCodeField,
  OutcomeNotice,
  ReasonField,
  Section,
  SIX_DIGITS,
  useAction,
} from '@/components/admin/trade-actions';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { CodeField, TextAreaField, TextField } from '@/components/ui/field';
import type { AdminTrade } from '@/lib/admin/load';
import { isOverLimit, isReason, isResultPercent, proofPath, PROOF_TYPES } from '@/lib/admin/trades';
import { supabaseBrowser } from '@/lib/supabase/browser';

const ACCEPT = Object.keys(PROOF_TYPES).join(',');
const NOTE_MAX = 500;

type CallError = { code?: string; message?: string; hint?: string } | null;

/**
 * Uploads a proof into the trade's folder. One upload per chosen file: a retry after a
 * failed close reuses the path it already has, so no copy is left behind.
 */
function useProofUpload(tradeId: number) {
  const uploaded = useRef<{ file: File; path: string } | null>(null);

  return async function upload(file: File): Promise<{ path: string | null; error: CallError }> {
    if (uploaded.current?.file === file) return { path: uploaded.current.path, error: null };
    const path = proofPath(tradeId, file, crypto.randomUUID());
    if (!path) return { path: null, error: { code: '22023', message: 'proof file' } };
    const { error } = await supabaseBrowser()
      .storage.from('trade-proofs')
      .upload(path, file, { contentType: file.type, upsert: false });
    if (error) return { path: null, error: { message: error.message } };
    uploaded.current = { file, path };
    return { path, error: null };
  };
}

function ProofField({
  inputKey,
  onChange,
  error,
}: {
  inputKey: number;
  onChange: (file: File | null) => void;
  error: boolean;
}) {
  const t = useTranslations('admin.trades');
  return (
    <TextField
      key={inputKey}
      type="file"
      accept={ACCEPT}
      label={t('proof.file')}
      hint={t('proof.fileHint')}
      onChange={(event) => onChange(event.target.files?.[0] ?? null)}
      {...(error && { error: t('proof.fileError') })}
    />
  );
}

/** The percent field and its preview: nothing is sent until the preview matches the field. */
function usePreview(tradeId: number) {
  const [percent, setPercent] = useState('');
  const [preview, setPreview] = useState<{ percent: string; lines: ResultLine[] } | null>(null);
  const action = useAction();

  async function load() {
    const value = percent.trim();
    if (!isResultPercent(value)) return false;
    let lines: ResultLine[] = [];
    const ok = await action.run(
      async () => {
        const result = await supabaseBrowser().rpc('preview_trade_result', {
          p_trade_id: tradeId,
          p_result_percent: value,
        });
        lines = result.data ?? [];
        return result;
      },
      () => '',
    );
    action.setOutcome(null);
    if (ok) setPreview({ percent: value, lines });
    return ok;
  }

  const current = preview && preview.percent === percent.trim() ? preview : null;
  return { percent, setPercent, preview: current, load, action };
}

function PercentField({
  value,
  onChange,
  error,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  error: boolean;
  label: string;
}) {
  const t = useTranslations('admin.trades.result');
  return (
    <CodeField
      label={label}
      hint={t('percentHint')}
      inputMode="decimal"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      {...(error && { error: t('percentError') })}
    />
  );
}

/** Closing: the result in percent, a preview of every participant's share, then a fresh code. */
function CloseForm({ trade }: { trade: AdminTrade }) {
  const t = useTranslations('admin.trades');
  const action = useAction();
  const preview = usePreview(trade.id);
  const upload = useProofUpload(trade.id);
  const [overReason, setOverReason] = useState('');
  const [noteAr, setNoteAr] = useState('');
  const [noteEn, setNoteEn] = useState('');
  const [proof, setProof] = useState<File | null>(null);
  const [code, setCode] = useState('');
  const [problems, setProblems] = useState<Record<string, boolean>>({});
  const overLimit = isOverLimit(preview.percent.trim(), trade.max_loss_percent);

  async function showPreview() {
    const bad = !isResultPercent(preview.percent.trim());
    setProblems({ percent: bad });
    if (!bad) await preview.load();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!preview.preview) return;
    const found = {
      reason: overLimit && !isReason(overReason),
      code: !SIX_DIGITS.test(code),
      proof: proof !== null && proofPath(trade.id, proof, 'x') === null,
      notes: noteAr.length > NOTE_MAX || noteEn.length > NOTE_MAX,
    };
    setProblems(found);
    if (Object.values(found).some(Boolean)) return;
    if (!(await action.verifyCode(code))) return;

    let changed = 0;
    await action.run(
      async (requestId) => {
        let proofAt: string | null = null;
        if (proof) {
          const sent = await upload(proof);
          if (sent.error) return sent;
          proofAt = sent.path;
        }
        const result = await supabaseBrowser().rpc('close_trade', {
          p_trade_id: trade.id,
          p_result_percent: preview.preview!.percent,
          // Empty optional fields go as null: the database stores nothing for them.
          p_over_limit_reason: (overLimit ? overReason.trim() : null) as string,
          p_note_ar: (noteAr.trim() || null) as string,
          p_note_en: (noteEn.trim() || null) as string,
          p_proof_path: proofAt as string,
          p_request_id: requestId,
        });
        changed = result.data ?? 0;
        return result;
      },
      () => t('close.done', { count: changed }),
    );
    setCode('');
  }

  return (
    <Section id="close-title" title={t('close.title')} hint={t('close.hint')}>
      <OutcomeNotice outcome={action.outcome ?? preview.action.outcome} />
      <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
        <PercentField
          label={t('close.percent')}
          value={preview.percent}
          onChange={preview.setPercent}
          error={Boolean(problems.percent)}
        />
        <div>
          <Button
            type="button"
            variant="secondary"
            busy={preview.action.busy}
            onClick={showPreview}
          >
            {t('result.preview')}
          </Button>
        </div>

        {preview.preview && (
          <>
            <h4 className="font-semibold">{t('result.previewTitle')}</h4>
            <ResultLines lines={preview.preview.lines} mode="close" />
            {overLimit && (
              <>
                <Notice
                  kind="error"
                  title={t('close.overLimit', { percent: trade.max_loss_percent })}
                />
                <ReasonField
                  label={t('close.overLimitReason')}
                  value={overReason}
                  onChange={setOverReason}
                  error={Boolean(problems.reason)}
                />
              </>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <TextAreaField
                label={t('close.noteAr')}
                dir="rtl"
                maxLength={NOTE_MAX}
                value={noteAr}
                onChange={(event) => setNoteAr(event.target.value)}
              />
              <TextAreaField
                label={t('close.noteEn')}
                dir="ltr"
                maxLength={NOTE_MAX}
                value={noteEn}
                onChange={(event) => setNoteEn(event.target.value)}
              />
            </div>
            <ProofField inputKey={0} onChange={setProof} error={Boolean(problems.proof)} />
            <AppCodeField value={code} onChange={setCode} error={Boolean(problems.code)} />
            <div>
              <Button type="submit" busy={action.busy}>
                {t('close.submit')}
              </Button>
            </div>
          </>
        )}
      </form>
    </Section>
  );
}

/** A correction: the right percent, what it changes for each participant, a reason and a code. */
function CorrectForm({ trade }: { trade: AdminTrade }) {
  const t = useTranslations('admin.trades');
  const action = useAction();
  const preview = usePreview(trade.id);
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [problems, setProblems] = useState<Record<string, boolean>>({});

  async function showPreview() {
    const value = preview.percent.trim();
    const bad = !isResultPercent(value);
    setProblems({ percent: bad });
    if (!bad) await preview.load();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!preview.preview) return;
    const found = { reason: !isReason(reason), code: !SIX_DIGITS.test(code) };
    setProblems(found);
    if (found.reason || found.code) return;
    if (!(await action.verifyCode(code))) return;

    let changed = 0;
    const ok = await action.run(
      async (requestId) => {
        const result = await supabaseBrowser().rpc('correct_trade_result', {
          p_trade_id: trade.id,
          p_result_percent: preview.preview!.percent,
          p_reason: reason.trim(),
          p_request_id: requestId,
        });
        changed = result.data ?? 0;
        return result;
      },
      () => t('correct.done', { count: changed }),
    );
    setCode('');
    if (ok) {
      setReason('');
      preview.setPercent('');
    }
  }

  return (
    <Section id="correct-title" title={t('correct.title')} hint={t('correct.hint')}>
      <OutcomeNotice outcome={action.outcome ?? preview.action.outcome} />
      <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
        <PercentField
          label={t('correct.percent')}
          value={preview.percent}
          onChange={preview.setPercent}
          error={Boolean(problems.percent)}
        />
        <div>
          <Button
            type="button"
            variant="secondary"
            busy={preview.action.busy}
            onClick={showPreview}
          >
            {t('result.preview')}
          </Button>
        </div>

        {preview.preview && (
          <>
            <h4 className="font-semibold">{t('result.previewTitle')}</h4>
            <ResultLines lines={preview.preview.lines} mode="correct" />
            <ReasonField value={reason} onChange={setReason} error={Boolean(problems.reason)} />
            <AppCodeField value={code} onChange={setCode} error={Boolean(problems.code)} />
            <div>
              <Button type="submit" variant="destructive" busy={action.busy}>
                {t('correct.submit')}
              </Button>
            </div>
          </>
        )}
      </form>
    </Section>
  );
}

/** Attaching a proof after the closing, for a trade that has none yet or needs another. */
function ProofForm({ trade }: { trade: AdminTrade }) {
  const t = useTranslations('admin.trades');
  const action = useAction();
  const upload = useProofUpload(trade.id);
  const [proof, setProof] = useState<File | null>(null);
  const [inputKey, setInputKey] = useState(0);
  const [problem, setProblem] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const bad = proof === null || proofPath(trade.id, proof, 'x') === null;
    setProblem(bad);
    if (bad) return;
    const ok = await action.run(
      async (requestId) => {
        const sent = await upload(proof);
        if (sent.error || !sent.path) return { error: sent.error };
        return supabaseBrowser().rpc('attach_trade_proof', {
          p_trade_id: trade.id,
          p_object_path: sent.path,
          p_request_id: requestId,
        });
      },
      () => t('proof.done'),
    );
    if (ok) {
      setProof(null);
      setInputKey((key) => key + 1);
    }
  }

  return (
    <Section id="proof-title" title={t('proof.title')} hint={t('proof.hint')}>
      <OutcomeNotice outcome={action.outcome} />
      <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
        <ProofField inputKey={inputKey} onChange={setProof} error={problem} />
        <div>
          <Button type="submit" variant="secondary" busy={action.busy}>
            {t('proof.submit')}
          </Button>
        </div>
      </form>
    </Section>
  );
}

/** What the admin can do with a trade's result: close it, correct it, attach a proof. */
export function TradeResultActions({ trade }: { trade: AdminTrade }) {
  const t = useTranslations('admin.trades');
  if (trade.phase !== 'executed' && trade.phase !== 'closed') return null;

  return (
    <section aria-labelledby="result-actions-title" className="flex flex-col gap-3">
      <h2 id="result-actions-title" className="text-lg font-semibold">
        {t('result.actions')}
      </h2>
      {trade.phase === 'executed' && <CloseForm trade={trade} />}
      {trade.phase === 'closed' && <CorrectForm trade={trade} />}
      {trade.phase === 'closed' && <ProofForm trade={trade} />}
    </section>
  );
}
