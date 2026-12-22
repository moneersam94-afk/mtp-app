/**
 * Support tickets as the app knows them (redesign step 10c). The database checks every
 * rule again (supabase/migrations/..._support_tickets.sql); these only spare a round trip.
 */

export const SUPPORT_CATEGORIES = [
  'deposit',
  'withdrawal',
  'trade_dispute',
  'house_trade_dispute',
  'account',
  'other',
] as const;
export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];

export const SUPPORT_STATUSES = ['waiting_us', 'waiting_you', 'closed'] as const;
export type SupportStatus = (typeof SUPPORT_STATUSES)[number];

export const isSupportCategory = (value: unknown): value is SupportCategory =>
  typeof value === 'string' && (SUPPORT_CATEGORIES as readonly string[]).includes(value);

export const isSupportStatus = (value: unknown): value is SupportStatus =>
  typeof value === 'string' && (SUPPORT_STATUSES as readonly string[]).includes(value);

export const SUBJECT_MIN = 3;
export const SUBJECT_MAX = 120;
export const BODY_MAX = 4000;
/** The bucket's own limit (10 MB). */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const FILE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'] as const;
export const ACCEPTED_FILES = FILE_TYPES.join(',');

const extension: Record<(typeof FILE_TYPES)[number], string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

/** A subject on one line, as the database stores it, or null when it is too short or long. */
export function cleanSubject(value: string): string | null {
  const clean = value.trim().replace(/\s+/g, ' ');
  return clean.length >= SUBJECT_MIN && clean.length <= SUBJECT_MAX ? clean : null;
}

/** A message without the space around it, or null when it is empty or too long. */
export function cleanBody(value: string): string | null {
  const clean = value.trim();
  return clean.length >= 1 && clean.length <= BODY_MAX ? clean : null;
}

export type FileProblem = 'type' | 'size' | 'count';

/** Why the chosen files cannot be sent, or null when they can. */
export function checkFiles(files: readonly File[], limit: number): FileProblem | null {
  if (files.length > limit) return 'count';
  for (const file of files) {
    if (!(FILE_TYPES as readonly string[]).includes(file.type)) return 'type';
    if (file.size > MAX_FILE_BYTES) return 'size';
  }
  return null;
}

/** Where a file goes: <user>/<folder>/<file id>.<ext>, the only shape storage accepts. */
export function attachmentPath(userId: string, folder: string, fileId: string, type: string) {
  const ext = extension[type as (typeof FILE_TYPES)[number]] ?? 'bin';
  return `${userId}/${folder}/${fileId}.${ext}`;
}

export type SupportErrorKey =
  | 'category'
  | 'subject'
  | 'body'
  | 'trade'
  | 'house_position'
  | 'files'
  | 'upload'
  | 'daily_tickets'
  | 'open_tickets'
  | 'daily_messages'
  | 'ticket'
  | 'closed'
  | 'unknown';

const HINTS = new Set<SupportErrorKey>([
  'category',
  'subject',
  'body',
  'trade',
  'house_position',
  'files',
  'daily_tickets',
  'open_tickets',
  'daily_messages',
  'ticket',
]);

/** The database names each refusal in the error's hint; PT503 is support not open yet. */
export function supportErrorKey(
  error: { code?: string; hint?: string | null } | null,
): SupportErrorKey {
  const hint = error?.hint as SupportErrorKey | undefined;
  if (hint && HINTS.has(hint)) return hint;
  if (error?.code === 'PT503') return 'closed';
  return 'unknown';
}

/** The size of a file as people read it: "820 KB", "2.4 MB". */
export function fileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
