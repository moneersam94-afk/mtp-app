import { describe, expect, it } from 'vitest';

import { isPicture, kycAdminErrorKey, readDocuments, readKycListStatus } from './kyc';

describe('kycAdminErrorKey', () => {
  it.each([
    [{ code: 'PT409', hint: 'not_in_review' }, 'changed'],
    [{ code: 'PT409', hint: 'not_approved' }, 'changed'],
    [{ code: '22023', hint: 'reason' }, 'reason'],
    [{ code: '22023' }, 'generic'],
    [{ code: 'P0002' }, 'notFound'],
    [{ code: '42501', message: 'A fresh two-factor code is required' }, 'freshCode'],
    [{ code: '42501', message: 'Permission required: kyc.review' }, 'generic'],
    [null, 'generic'],
  ])('reads %j as %s', (error, key) => {
    expect(kycAdminErrorKey(error)).toBe(key);
  });
});

describe('the list and its documents', () => {
  it('shows the waiting list unless another known list is asked for', () => {
    expect(readKycListStatus('approved')).toBe('approved');
    expect(readKycListStatus('revoked')).toBe('revoked');
    expect(readKycListStatus('all')).toBe('in_review');
    expect(readKycListStatus(undefined)).toBe('in_review');
  });

  it('reads only well-formed documents', () => {
    expect(
      readDocuments([
        { id: 1, kind: 'front' },
        { id: 2, kind: 'selfie' },
        { id: 'x', kind: 'back' },
        { id: 3, kind: 'other' },
        null,
      ]),
    ).toEqual([
      { id: 1, kind: 'front' },
      { id: 2, kind: 'selfie' },
    ]);
    expect(readDocuments(null)).toEqual([]);
  });

  it('shows pictures on the page and opens a PDF apart', () => {
    expect(isPicture('u/f/front.jpg')).toBe(true);
    expect(isPicture('u/f/selfie.webp')).toBe(true);
    expect(isPicture('u/f/front.pdf')).toBe(false);
  });
});
