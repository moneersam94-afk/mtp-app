/**
 * The support team's side of the tickets (redesign step 10c-2). The database checks every
 * rule again (supabase/migrations/20270103100000_support_admin.sql).
 */

export const SUPPORT_INBOX_STATUSES = ['waiting_us', 'waiting_you', 'closed'] as const;
export type SupportInboxStatus = (typeof SUPPORT_INBOX_STATUSES)[number];

/** The list the admin asked for in the address; anything else is the waiting list. */
export function readSupportInboxStatus(value: unknown): SupportInboxStatus {
  return SUPPORT_INBOX_STATUSES.includes(value as SupportInboxStatus)
    ? (value as SupportInboxStatus)
    : 'waiting_us';
}

export type AdminSupportErrorKey =
  'body' | 'files' | 'upload' | 'ticket' | 'title' | 'text' | 'reply' | 'generic';

/** The database names each refusal in the error's hint. */
export function adminSupportErrorKey(
  error: { code?: string; hint?: string | null } | null,
): AdminSupportErrorKey {
  switch (error?.hint) {
    case 'body':
      return 'body';
    case 'files':
      return 'files';
    case 'ticket':
      return 'ticket';
    case 'title':
      return 'title';
    case 'reply':
      return 'reply';
    default:
      return 'generic';
  }
}

export type Bilingual = { ar: string | null; en: string | null };

/**
 * Admin-written text in the language asked for, or the other one when it is missing
 * (CLAUDE.md §6); `missing` says the asked language was not written.
 */
export function pickLanguage(text: Bilingual, language: 'ar' | 'en') {
  const asked = text[language];
  const other = text[language === 'ar' ? 'en' : 'ar'];
  return { value: asked ?? other ?? '', missing: asked === null };
}

/** A canned reply's two titles and texts, without the space around them; null when empty. */
export function cleanCanned(value: string): string | null {
  const clean = value.trim();
  return clean.length > 0 ? clean : null;
}

export const CANNED_TITLE_MAX = 80;
