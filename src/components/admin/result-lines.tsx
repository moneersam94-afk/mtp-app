import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

import { Amount, ProfitLoss } from '@/components/ui/amount';
import { addUsdt, parseUsdt, subtractUsdt, type Usdt } from '@/lib/money';

/** One participant's share of a result, as the database computed it (never the browser). */
export type ResultLine = {
  participation_id: number;
  email: string | null;
  amount: string;
  profit: string;
  loss: string;
  fee: string;
  first_share: string;
  second_share: string;
  net: string;
  returned: string;
  /** Corrections only: what this one changes for the participant. */
  change?: string;
  /** What a correction could not take back (estimated in a preview, recorded after). */
  shortfall?: string;
};

function sum(lines: ResultLine[], pick: (line: ResultLine) => string): Usdt {
  return lines.reduce((total, line) => addUsdt(total, parseUsdt(pick(line))), parseUsdt('0'));
}

function Figure({
  label,
  children,
  testId,
}: {
  label: string;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <div className="flex flex-col">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd data-testid={testId}>{children}</dd>
    </div>
  );
}

/**
 * Each participant's result: what they put in, the profit or loss, the fee, and what they
 * get back. A correction also shows what changes and what could not be taken back. The
 * totals are only added up for display; the database's figures are the record.
 */
export function ResultLines({ lines, mode }: { lines: ResultLine[]; mode: 'close' | 'correct' }) {
  const t = useTranslations('admin.trades.result');
  if (lines.length === 0) return <p className="text-muted-foreground">{t('noParticipants')}</p>;

  const fees = sum(lines, (line) => line.fee);
  const shares = addUsdt(
    sum(lines, (line) => line.first_share),
    sum(lines, (line) => line.second_share),
  );
  const shortfall = sum(lines, (line) => line.shortfall ?? '0');

  return (
    <div className="flex flex-col gap-3">
      <dl className="grid grid-cols-2 gap-3 rounded-xl bg-card p-4 sm:grid-cols-4">
        <Figure label={t('participants')}>
          <bdi dir="ltr" className="tabular-nums">
            {lines.length}
          </bdi>
        </Figure>
        <Figure label={t('totalNet')} testId="result-total-net">
          <ProfitLoss value={sum(lines, (line) => line.net)} />
        </Figure>
        <Figure label={t('totalFee')} testId="result-total-fee">
          <Amount value={fees} />
        </Figure>
        <Figure label={t('revenue')} testId="result-revenue">
          <Amount value={subtractUsdt(fees, shares)} />
        </Figure>
        {mode === 'correct' && (
          <Figure label={t('totalChange')} testId="result-total-change">
            <ProfitLoss value={sum(lines, (line) => line.change ?? '0')} />
          </Figure>
        )}
        {!shortfall.isZero() && (
          <Figure label={t('shortfall')} testId="result-shortfall">
            <Amount value={shortfall} />
          </Figure>
        )}
      </dl>
      <ul className="flex flex-col divide-y rounded-xl bg-card px-4">
        {lines.map((line) => {
          const result = subtractUsdt(parseUsdt(line.profit), parseUsdt(line.loss));
          const lineShares = addUsdt(parseUsdt(line.first_share), parseUsdt(line.second_share));
          return (
            <li key={line.participation_id} data-testid="result-line" className="py-3">
              <p className="font-semibold wrap-anywhere">
                <bdi dir="ltr">{line.email ?? t('unknownUser')}</bdi>
              </p>
              <dl className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Figure label={t('amount')}>
                  <Amount value={parseUsdt(line.amount)} />
                </Figure>
                <Figure label={t('result')} testId="line-result">
                  <ProfitLoss value={result} />
                </Figure>
                <Figure label={t('fee')} testId="line-fee">
                  <Amount value={parseUsdt(line.fee)} />
                </Figure>
                <Figure label={t('returned')} testId="line-returned">
                  <Amount value={parseUsdt(line.returned)} />
                </Figure>
                {!lineShares.isZero() && (
                  <Figure label={t('shares')}>
                    <Amount value={lineShares} />
                  </Figure>
                )}
                {line.change !== undefined && (
                  <Figure label={t('change')} testId="line-change">
                    <ProfitLoss value={parseUsdt(line.change)} />
                  </Figure>
                )}
                {line.shortfall !== undefined && !parseUsdt(line.shortfall).isZero() && (
                  <Figure label={t('shortfall')} testId="line-shortfall">
                    <Amount value={parseUsdt(line.shortfall)} />
                  </Figure>
                )}
              </dl>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
