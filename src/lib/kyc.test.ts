import { describe, expect, it } from 'vitest';

import {
  acceptedTypes,
  checkFile,
  cleanName,
  COUNTRY_CODES,
  countryOptions,
  birthDateFrom,
  isBirthDate,
  kycErrorKey,
  MAX_FILE_BYTES,
  neededFiles,
  normalizeIdNumber,
  objectPath,
} from './kyc';

describe('the files a document needs', () => {
  it('asks a passport for its front and a selfie, other documents for their back too', () => {
    expect(neededFiles('passport')).toEqual(['front', 'selfie']);
    expect(neededFiles('national_id')).toEqual(['front', 'back', 'selfie']);
    expect(neededFiles('driving_licence')).toEqual(['front', 'back', 'selfie']);
  });

  it('takes pictures and PDFs, but a selfie only as a picture', () => {
    expect(acceptedTypes('front')).toContain('application/pdf');
    expect(acceptedTypes('selfie')).not.toContain('pdf');
    expect(checkFile('front', { type: 'application/pdf', size: 1000 })).toBeNull();
    expect(checkFile('selfie', { type: 'application/pdf', size: 1000 })).toBe('type');
    expect(checkFile('selfie', { type: 'image/webp', size: 1000 })).toBeNull();
    expect(checkFile('back', { type: 'image/gif', size: 1000 })).toBe('type');
  });

  it('takes up to 10 MB, and refuses an empty file or none', () => {
    expect(checkFile('front', { type: 'image/png', size: MAX_FILE_BYTES })).toBeNull();
    expect(checkFile('front', { type: 'image/png', size: MAX_FILE_BYTES + 1 })).toBe('size');
    expect(checkFile('front', { type: 'image/png', size: 0 })).toBe('size');
    expect(checkFile('front', null)).toBe('missing');
  });

  it('puts each file where the storage rules allow it', () => {
    const user = '00000000-0000-4000-8000-000000000001';
    const folder = '11111111-2222-4333-8444-555555555555';
    expect(objectPath(user, folder, 'front', 'image/jpeg')).toBe(`${user}/${folder}/front.jpg`);
    expect(objectPath(user, folder, 'selfie', 'image/webp')).toBe(`${user}/${folder}/selfie.webp`);
    expect(() => objectPath(user, folder, 'back', 'image/gif')).toThrow();
  });
});

describe('the typed data', () => {
  it('keeps an ID number as the database does', () => {
    expect(normalizeIdNumber(' ab-12 3456 ')).toBe('AB123456');
    expect(normalizeIdNumber('Z-9 9')).toBeNull();
    expect(normalizeIdNumber('9'.repeat(30))).toBe('9'.repeat(30));
    expect(normalizeIdNumber('9'.repeat(31))).toBeNull();
    expect(normalizeIdNumber('ZZ/999')).toBeNull();
  });

  it('keeps a name with single spaces', () => {
    expect(cleanName('  Test   Person ')).toBe('Test Person');
    expect(cleanName('محمد  أحمد')).toBe('محمد أحمد');
    expect(cleanName(' S ')).toBeNull();
    expect(cleanName('n'.repeat(101))).toBeNull();
    expect(cleanName(`Some${String.fromCharCode(1)}Name`)).toBeNull();
  });

  it('takes a real date of birth from 1900 up to yesterday', () => {
    expect(isBirthDate('1990-02-03', '2026-12-05')).toBe(true);
    expect(isBirthDate('1900-01-01', '2026-12-05')).toBe(true);
    expect(isBirthDate('1899-12-31', '2026-12-05')).toBe(false);
    expect(isBirthDate('2026-12-05', '2026-12-05')).toBe(false);
    expect(isBirthDate('1990-02-30', '2026-12-05')).toBe(false);
    expect(isBirthDate('', '2026-12-05')).toBe(false);
  });

  it("names every country in the reader's language, sorted", () => {
    expect(new Set(COUNTRY_CODES).size).toBe(COUNTRY_CODES.length);
    expect(COUNTRY_CODES.every((code) => /^[A-Z]{2}$/.test(code))).toBe(true);
    const en = countryOptions('en');
    expect(en.find((c) => c.code === 'SA')?.name).toBe('Saudi Arabia');
    expect(en.map((c) => c.name)).toEqual(
      [...en.map((c) => c.name)].sort((a, b) => a.localeCompare(b, 'en')),
    );
    expect(countryOptions('ar').find((c) => c.code === 'SA')?.name).toBe(
      'المملكة العربية السعودية',
    );
  });
});

describe('kycErrorKey', () => {
  it.each([
    [{ code: 'PT409', hint: 'in_review' }, 'in_review'],
    [{ code: 'PT409', hint: 'approved' }, 'approved'],
    [{ code: 'PT429', hint: 'daily_limit' }, 'daily_limit'],
    [{ code: '22023', hint: 'files' }, 'files'],
    [{ code: '22023', hint: 'id_number' }, 'id_number'],
    [{ code: 'PT503', hint: 'kyc' }, 'closed'],
    [{ code: '22023' }, 'generic'],
    [null, 'generic'],
  ])('reads %j as %s', (error, key) => {
    expect(kycErrorKey(error)).toBe(key);
  });
});

describe('the three birth date fields', () => {
  it('joins day, month and year into one date, padding the short parts', () => {
    expect(birthDateFrom('3', '2', '1990')).toBe('1990-02-03');
    expect(birthDateFrom(' 27 ', '12', '1985')).toBe('1985-12-27');
    expect(birthDateFrom('03', '02', '1990')).toBe('1990-02-03');
  });

  it('reads Arabic-Indic and Persian digits as 0-9', () => {
    expect(birthDateFrom('٣', '٢', '١٩٩٠')).toBe('1990-02-03');
    expect(birthDateFrom('۲۷', '۱۲', '۱۹۸۵')).toBe('1985-12-27');
  });

  it('refuses an empty part, letters, signs and a short or long year', () => {
    expect(birthDateFrom('', '2', '1990')).toBeNull();
    expect(birthDateFrom('3', '', '1990')).toBeNull();
    expect(birthDateFrom('3', '2', '90')).toBeNull();
    expect(birthDateFrom('3', '2', '19900')).toBeNull();
    expect(birthDateFrom('123', '2', '1990')).toBeNull();
    expect(birthDateFrom('3a', '2', '1990')).toBeNull();
    expect(birthDateFrom('-3', '2', '1990')).toBeNull();
    expect(birthDateFrom('3.5', '2', '1990')).toBeNull();
  });

  it('leaves the calendar to isBirthDate', () => {
    expect(isBirthDate(birthDateFrom('30', '2', '1990') as string, '2026-12-05')).toBe(false);
    expect(isBirthDate(birthDateFrom('29', '2', '2000') as string, '2026-12-05')).toBe(true);
    expect(isBirthDate(birthDateFrom('1', '13', '1990') as string, '2026-12-05')).toBe(false);
  });
});
