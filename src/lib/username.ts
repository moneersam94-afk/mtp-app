/**
 * The username's rules as the screen knows them (task 1.9c). The database decides
 * (supabase/migrations/..._usernames.sql); these only explain a refusal before asking.
 */

export const USERNAME_MAX = 20;

/** What the database answers while a name is typed (public.check_username). */
export type UsernameStatus = 'invalid' | 'reserved' | 'taken' | 'yours' | 'available';

export const USERNAME_STATUSES: readonly UsernameStatus[] = [
  'invalid',
  'reserved',
  'taken',
  'yours',
  'available',
];

export const isUsernameStatus = (value: unknown): value is UsernameStatus =>
  typeof value === 'string' && (USERNAME_STATUSES as readonly string[]).includes(value);

/** As the database keeps it: no spaces around, lowercase. */
export const normalizeUsername = (value: string) => value.trim().toLowerCase();

/** The allowed form, after normalizing. */
export function isUsernameForm(value: string): boolean {
  return /^[a-z][a-z0-9_.]{2,19}$/.test(value) && !value.includes('..') && !value.endsWith('.');
}

/** The first letter shown when there is no picture. */
export const initialOf = (username: string | null | undefined) =>
  (username?.trim()[0] ?? '?').toUpperCase();

export type UsernameErrorKey = 'invalid' | 'reserved' | 'taken' | 'too_soon' | 'closed' | 'generic';

/** The reason a choice was refused, from the database's hint. */
export function usernameErrorKey(error: { code?: string; hint?: string } | null): UsernameErrorKey {
  const hint = error?.hint;
  if (hint === 'invalid' || hint === 'reserved' || hint === 'taken') return hint;
  if (hint === 'too_soon' || hint === 'closed') return hint;
  return 'generic';
}

/** When a refused change may be tried again: the database puts it in the error's detail. */
export function retryAt(error: { hint?: string; details?: string } | null): string | null {
  if (error?.hint !== 'too_soon' || !error.details) return null;
  // PostgreSQL writes "2027-01-04 10:00:00.5+00"; JavaScript reads "2027-01-04T10:00:00.5+00:00".
  const iso = error.details
    .trim()
    .replace(' ', 'T')
    .replace(/([+-]\d{2})$/, '$1:00');
  const time = new Date(iso);
  return Number.isNaN(time.getTime()) ? null : time.toISOString();
}
