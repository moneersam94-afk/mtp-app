import { describe, expect, it } from 'vitest';

import { adminSupportErrorKey, cleanCanned, pickLanguage, readSupportInboxStatus } from './support';

describe('readSupportInboxStatus', () => {
  it('keeps a known list and falls back to the waiting one', () => {
    expect(readSupportInboxStatus('closed')).toBe('closed');
    expect(readSupportInboxStatus('waiting_you')).toBe('waiting_you');
    expect(readSupportInboxStatus('open')).toBe('waiting_us');
    expect(readSupportInboxStatus(undefined)).toBe('waiting_us');
  });
});

describe('adminSupportErrorKey', () => {
  it('reads the hint the database gives', () => {
    expect(adminSupportErrorKey({ code: '22023', hint: 'body' })).toBe('body');
    expect(adminSupportErrorKey({ code: '22023', hint: 'title' })).toBe('title');
    expect(adminSupportErrorKey({ code: 'P0002', hint: 'ticket' })).toBe('ticket');
    expect(adminSupportErrorKey({ code: '42501' })).toBe('generic');
    expect(adminSupportErrorKey(null)).toBe('generic');
  });
});

describe('pickLanguage', () => {
  it('uses the asked language, else the other one, and says so', () => {
    expect(pickLanguage({ ar: 'مرحبًا', en: 'Hello' }, 'en')).toEqual({
      value: 'Hello',
      missing: false,
    });
    expect(pickLanguage({ ar: 'مرحبًا', en: null }, 'en')).toEqual({
      value: 'مرحبًا',
      missing: true,
    });
    expect(pickLanguage({ ar: null, en: null }, 'ar')).toEqual({ value: '', missing: true });
  });
});

describe('cleanCanned', () => {
  it('trims and turns empty into null', () => {
    expect(cleanCanned('  Hi  ')).toBe('Hi');
    expect(cleanCanned('   ')).toBeNull();
  });
});
