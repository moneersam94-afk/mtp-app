/** What the admin sees when the database refuses a withdrawal action. */
export type WithdrawalErrorKey =
  | 'generic'
  | 'invalid'
  | 'freshCode'
  | 'reason'
  | 'withdrawalChanged'
  | 'kycMissing'
  | 'userPaused'
  | 'frozen'
  | 'securityHold'
  | 'addressRefused'
  | 'txidUsed'
  | 'txidFormat'
  | 'unknownUser'
  | 'tooManyChosen'
  | 'noneChosen'
  | 'notFound';

/**
 * The database's answers for withdrawal actions
 * (supabase/migrations/20261213100000_withdrawal_sending.sql): PT409 with a hint when the
 * withdrawal is no longer where the action needs it, 22023 for values it refuses, 23001
 * for a change it never allows, P0002 for something that does not exist, 42501 for a
 * missing permission or a two-factor code that is not fresh.
 */
export function withdrawalErrorKey(
  error: { code?: string; message?: string; hint?: string } | null,
): WithdrawalErrorKey {
  const hint = error?.hint;
  switch (error?.code) {
    case 'PT409':
      if (hint === 'kyc') return 'kycMissing';
      if (hint === 'user_paused') return 'userPaused';
      if (hint === 'frozen') return 'frozen';
      if (hint === 'security_hold') return 'securityHold';
      if (hint === 'address_refused') return 'addressRefused';
      if (hint === 'txid_used') return 'txidUsed';
      return 'withdrawalChanged';
    case '22023':
      if (hint === 'reason') return 'reason';
      if (hint === 'address_blocked' || hint === 'address_refused') return 'addressRefused';
      if (hint === 'txid_format') return 'txidFormat';
      if (hint === 'txid_used') return 'txidUsed';
      if (hint === 'too_many') return 'tooManyChosen';
      if (hint === 'none_chosen') return 'noneChosen';
      return 'invalid';
    case 'P0002':
      return hint === 'unknown_user' ? 'unknownUser' : 'notFound';
    case '42501':
      return error.message?.includes('fresh two-factor') ? 'freshCode' : 'generic';
    default:
      return 'generic';
  }
}

/** The keys whose database message is worth showing as it is, after the admin's text. */
export const SHOW_DETAIL: ReadonlySet<WithdrawalErrorKey> = new Set([
  'generic',
  'invalid',
  'withdrawalChanged',
  'txidUsed',
  'notFound',
]);

const TX_HASH = /^0x[0-9a-fA-F]{64}$/;

/** A transaction hash, as the database keeps it (lowercase), or null. */
export function readTxHash(value: string): string | null {
  const hash = value.trim();
  return TX_HASH.test(hash) ? hash.toLowerCase() : null;
}

export type TxidItem = { withdrawal_id: number; tx_hash: string };

export type TxidFile =
  | { ok: true; items: TxidItem[] }
  | { ok: false; problem: 'header' | 'empty' | 'line' | 'duplicate'; line?: number };

/**
 * The results file the wallet tool writes after sending a batch: a header line
 * "withdrawal,tx_hash", then one line per withdrawal. A pasted copy may have Windows line
 * ends or no last line end; anything else is refused, with the line it stopped at.
 */
export function parseTxidFile(text: string): TxidFile {
  const lines = text.replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n');
  if (lines[0]?.trim() !== 'withdrawal,tx_hash') return { ok: false, problem: 'header', line: 1 };
  const items: TxidItem[] = [];
  const seen = new Set<string>();
  for (let index = 1; index < lines.length; index += 1) {
    const parts = (lines[index] as string).split(',');
    const id = parts[0]?.trim() ?? '';
    const hash = readTxHash(parts[1] ?? '');
    if (parts.length !== 2 || !/^[1-9][0-9]{0,17}$/.test(id) || !hash) {
      return { ok: false, problem: 'line', line: index + 1 };
    }
    if (seen.has(id) || seen.has(hash)) return { ok: false, problem: 'duplicate', line: index + 1 };
    seen.add(id);
    seen.add(hash);
    items.push({ withdrawal_id: Number(id), tx_hash: hash });
  }
  if (items.length === 0) return { ok: false, problem: 'empty' };
  return { ok: true, items };
}

/** The start of a batch fingerprint in groups of four, the way the wallet tool prints it. */
export function shortFingerprint(fingerprint: string): string {
  return (fingerprint.slice(0, 16).match(/.{1,4}/g) ?? []).join(' ');
}

/** The name the batch file is saved under, the one the wallet tool's guide uses. */
export const batchFileName = (batchId: number) => `withdrawals-batch-${batchId}.csv`;

/** The open statuses, in the order the money moves. */
export const OPEN_STATUSES = ['pending', 'approved', 'in_batch', 'broadcast'] as const;
export type OpenStatus = (typeof OPEN_STATUSES)[number];
export const isOpenStatus = (value: string): value is OpenStatus =>
  (OPEN_STATUSES as readonly string[]).includes(value);

/** A batch holds at most this many withdrawals, like the database's lock_withdrawals. */
export const MAX_CHOSEN = 200;
