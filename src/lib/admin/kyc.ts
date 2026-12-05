/** What the admin sees when the database refuses an identity decision (task 1.9). */
export type KycAdminErrorKey = 'generic' | 'freshCode' | 'reason' | 'changed' | 'notFound';

export const KYC_LIST_STATUSES = ['in_review', 'approved', 'rejected', 'revoked'] as const;
export type KycListStatus = (typeof KYC_LIST_STATUSES)[number];

/** The list the admin asked for in the address; anything else is the waiting list. */
export function readKycListStatus(value: unknown): KycListStatus {
  return KYC_LIST_STATUSES.includes(value as KycListStatus)
    ? (value as KycListStatus)
    : 'in_review';
}

/**
 * The database's answers (supabase/migrations/20261214100000_kyc.sql): PT409 when the
 * submission is no longer where the action needs it, 22023 for a missing reason, P0002 for
 * something that does not exist, 42501 for a missing permission or a code that is not fresh.
 */
export function kycAdminErrorKey(
  error: { code?: string; message?: string; hint?: string } | null,
): KycAdminErrorKey {
  switch (error?.code) {
    case 'PT409':
      return 'changed';
    case '22023':
      return error.hint === 'reason' ? 'reason' : 'generic';
    case 'P0002':
      return 'notFound';
    case '42501':
      return error.message?.includes('fresh two-factor') ? 'freshCode' : 'generic';
    default:
      return 'generic';
  }
}

/** The documents of a submission, as the list returns them (built in the database as JSON). */
export function readDocuments(value: unknown): { id: number; kind: 'front' | 'back' | 'selfie' }[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is { id: number; kind: 'front' | 'back' | 'selfie' } =>
      typeof item === 'object' &&
      item !== null &&
      Number.isInteger((item as { id?: unknown }).id) &&
      ['front', 'back', 'selfie'].includes((item as { kind?: unknown }).kind as string),
  );
}

/** How long a signed link to a document works, in seconds (approved: 10 minutes). */
export const DOCUMENT_LINK_SECONDS = 600;

/** Pictures are shown on the page; a PDF only opens in its own tab. */
export const isPicture = (path: string) => /\.(png|jpe?g|webp)$/i.test(path);
