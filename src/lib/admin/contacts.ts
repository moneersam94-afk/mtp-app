/**
 * The subscriber contact export (CLAUDE.md §4c): every confirmed email with its language, for
 * notices outside the site when it cannot be reached. The database checks the permission and
 * the fresh code, and records the export (supabase/migrations/20270131100000_ops_health_contacts.sql).
 */
import { csvFile } from '@/lib/wallet/history';

export type Contact = { email: string; language: string; signed_up_at: string };

const isContact = (value: unknown): value is Contact =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Contact).email === 'string' &&
  typeof (value as Contact).language === 'string' &&
  typeof (value as Contact).signed_up_at === 'string';

/** The database's list, or null when it is not one: a partial file would mislead. */
export function readContacts(value: unknown): Contact[] | null {
  return Array.isArray(value) && value.every(isContact) ? value : null;
}

export function contactsCsv(contacts: Contact[]): string {
  return csvFile(
    ['email', 'language', 'signed_up_at_utc'],
    contacts.map((contact) => [contact.email, contact.language, contact.signed_up_at]),
  );
}

export const contactsFileName = (now: Date) => `contacts-${now.toISOString().slice(0, 10)}.csv`;
