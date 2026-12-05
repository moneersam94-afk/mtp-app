/** Identity verification (task 1.9): what the form checks before the database checks again. */

export const DOCUMENT_TYPES = ['passport', 'national_id', 'driving_licence'] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const FILE_KINDS = ['front', 'back', 'selfie'] as const;
export type FileKind = (typeof FILE_KINDS)[number];

export type KycStatus = 'unverified' | 'in_review' | 'approved' | 'rejected' | 'revoked';

/** The bucket's own limit (supabase/migrations/..._kyc.sql). */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

/** A passport has no back; every document needs a selfie holding it. */
export function neededFiles(type: DocumentType): FileKind[] {
  return type === 'passport' ? ['front', 'selfie'] : ['front', 'back', 'selfie'];
}

/** What the file input accepts for each kind. A selfie is a picture, never a PDF. */
export function acceptedTypes(kind: FileKind): string {
  return kind === 'selfie'
    ? 'image/jpeg,image/png,image/webp'
    : 'image/jpeg,image/png,image/webp,application/pdf';
}

export type FileProblem = 'missing' | 'type' | 'size';

export function checkFile(
  kind: FileKind,
  file: { type: string; size: number } | null,
): FileProblem | null {
  if (!file) return 'missing';
  const extension = EXTENSIONS[file.type];
  if (!extension || (kind === 'selfie' && extension === 'pdf')) return 'type';
  if (file.size === 0 || file.size > MAX_FILE_BYTES) return 'size';
  return null;
}

/** Where a file goes: the user's folder, then this submission's folder. */
export function objectPath(userId: string, folder: string, kind: FileKind, type: string): string {
  const extension = EXTENSIONS[type];
  if (!extension) throw new Error(`No extension for ${type}`);
  return `${userId}/${folder}/${kind}.${extension}`;
}

/** As the database keeps it: capitals and digits, spaces and dashes dropped. Null if invalid. */
export function normalizeIdNumber(value: string): string | null {
  const normalized = value.replace(/[\s-]/g, '').toUpperCase();
  return /^[A-Z0-9]{4,30}$/.test(normalized) ? normalized : null;
}

/** The name as on the document, with single spaces. Null if too short, too long or odd. */
export function cleanName(value: string): string | null {
  const cleaned = value.trim().replace(/\s+/g, ' ');
  if (cleaned.length < 2 || cleaned.length > 100 || /[\u0000-\u001f\u007f]/.test(cleaned))
    return null;
  return cleaned;
}

const EASTERN_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/g;

/** Arabic-Indic and Persian digits, as some phone keyboards type them, become 0-9. */
const westernDigits = (value: string) =>
  value.replace(EASTERN_DIGITS, (digit) => String(digit.charCodeAt(0) & 0xf));

/**
 * The day, month and year fields as one ISO date (YYYY-MM-DD), or null when a part is not
 * a number of the right length. Whether that date exists is isBirthDate's question.
 */
export function birthDateFrom(day: string, month: string, year: string): string | null {
  const [d, m, y] = [day, month, year].map((part) => westernDigits(part.trim())) as [
    string,
    string,
    string,
  ];
  if (!/^\d{1,2}$/.test(d) || !/^\d{1,2}$/.test(m) || !/^\d{4}$/.test(y)) return null;
  return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
}

/** A date of birth as an ISO date: a real day from 1900 up to yesterday (UTC). */
export function isBirthDate(value: string, today: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return false;
  return value >= '1900-01-01' && value < today;
}

export type KycErrorKey =
  | 'in_review'
  | 'approved'
  | 'daily_limit'
  | 'document_type'
  | 'full_name'
  | 'birth_date'
  | 'country'
  | 'id_number'
  | 'files'
  | 'closed'
  | 'upload'
  | 'generic';

const HINTS = new Set<KycErrorKey>([
  'in_review',
  'approved',
  'daily_limit',
  'document_type',
  'full_name',
  'birth_date',
  'country',
  'id_number',
  'files',
]);

/** The database names each refusal in the error's hint; PT503 is a feature not open yet. */
export function kycErrorKey(error: { code?: string; hint?: string | null } | null): KycErrorKey {
  const hint = error?.hint as KycErrorKey | undefined;
  if (hint && HINTS.has(hint)) return hint;
  if (error?.code === 'PT503') return 'closed';
  return 'generic';
}

/**
 * ISO 3166-1 alpha-2 codes. The names come from the browser (Intl.DisplayNames), in the
 * reader's language.
 */
export const COUNTRY_CODES = (
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS ' +
  'BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE ' +
  'EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM ' +
  'HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC ' +
  'LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA ' +
  'NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW ' +
  'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO ' +
  'TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'
).split(' ');

/** The countries in the reader's language, sorted for that language. */
export function countryOptions(locale: string): { code: string; name: string }[] {
  const names = new Intl.DisplayNames([locale], { type: 'region' });
  return COUNTRY_CODES.map((code) => ({ code, name: names.of(code) ?? code })).sort((a, b) =>
    a.name.localeCompare(b.name, locale),
  );
}
