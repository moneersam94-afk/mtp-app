import { describe, expect, it } from 'vitest';

import { contactsCsv, contactsFileName, readContacts } from './contacts';

const contact = {
  email: 'first@example.test',
  language: 'ar',
  signed_up_at: '2026-12-20T10:00:00+00:00',
};

describe('readContacts', () => {
  it('accepts the list the database returns', () => {
    expect(readContacts([contact])).toEqual([contact]);
    expect(readContacts([])).toEqual([]);
  });

  it('refuses anything else, so no partial file is written', () => {
    expect(readContacts(null)).toBeNull();
    expect(readContacts({ email: 'x' })).toBeNull();
    expect(readContacts([contact, { email: 'second@example.test', language: 'en' }])).toBeNull();
  });
});

describe('contactsCsv', () => {
  it('writes one quoted line per contact after the header', () => {
    expect(contactsCsv([contact])).toBe(
      '\ufeffemail,language,signed_up_at_utc\r\n' +
        '"first@example.test","ar","2026-12-20T10:00:00+00:00"\r\n',
    );
  });

  it('keeps an address that looks like a formula as text', () => {
    const csv = contactsCsv([{ ...contact, email: '=cmd@example.test' }]);
    expect(csv).toContain(`"'=cmd@example.test"`);
  });
});

it('names the file by the UTC day', () => {
  expect(contactsFileName(new Date('2026-12-22T23:30:00Z'))).toBe('contacts-2026-12-22.csv');
});
