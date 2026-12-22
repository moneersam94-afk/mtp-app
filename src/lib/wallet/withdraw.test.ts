import { describe, expect, it } from 'vitest';

import {
  checkAddress,
  endReasonKey,
  isCodeAnswer,
  isWithdrawAmount,
  toChecksum,
  withdrawErrorKey,
} from './withdraw';

describe('withdrawErrorKey', () => {
  it('reads the refusal the database names in the hint', () => {
    expect(withdrawErrorKey({ code: 'PT409', hint: 'kyc' })).toBe('kyc');
    expect(withdrawErrorKey({ code: 'PT409', hint: 'daily_amount' })).toBe('daily_amount');
    expect(withdrawErrorKey({ code: 'PT429', hint: 'too_many_requests' })).toBe(
      'too_many_requests',
    );
    expect(withdrawErrorKey({ code: '42501', hint: 'fresh_code' })).toBe('fresh_code');
    expect(withdrawErrorKey({ code: 'PT409', hint: 'security_hold' })).toBe('security_hold');
    expect(withdrawErrorKey({ code: 'PT503', hint: 'user_paused' })).toBe('user_paused');
  });

  it('falls back on the error code', () => {
    expect(withdrawErrorKey({ code: 'PT503' })).toBe('notAvailable');
    expect(withdrawErrorKey({ code: '22023', hint: 'something else' })).toBe('amount');
    expect(withdrawErrorKey({ code: '42501' })).toBe('generic');
    expect(withdrawErrorKey(null)).toBe('generic');
  });
});

describe('checkAddress', () => {
  // The examples of EIP-55 itself.
  const checksummed = [
    '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
    '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359',
    '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB',
    '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb',
  ];

  it('spells an address the way wallets do', () => {
    for (const address of checksummed) {
      expect(toChecksum(address.slice(2).toLowerCase())).toBe(address);
    }
  });

  it('accepts a correct checksum, and an address without one', () => {
    for (const address of checksummed) expect(checkAddress(address)).toBe('ok');
    expect(checkAddress(checksummed[0]!.toLowerCase())).toBe('ok');
    expect(checkAddress(`0x${checksummed[0]!.slice(2).toUpperCase()}`)).toBe('ok');
    expect(checkAddress(`  ${checksummed[1]} `)).toBe('ok');
  });

  it('catches a typo in a checksummed address', () => {
    expect(checkAddress('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD')).toBe('checksum');
    expect(checkAddress('0x5AAeb6053F3E94C9b9A09f33669435E7Ef1BeAed')).toBe('checksum');
  });

  it('refuses what is not an address', () => {
    expect(checkAddress('')).toBe('format');
    expect(checkAddress('5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed')).toBe('format');
    expect(checkAddress('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAe')).toBe('format');
    expect(checkAddress('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAedd')).toBe('format');
    expect(checkAddress('0xZaAeb6053F3E94C9b9A09f33669435E7Ef1BeAed')).toBe('format');
    expect(checkAddress('TQrY8tryqsYVCYS3MFbtffiPp2ccyn4STm')).toBe('format');
  });
});

describe('the rest', () => {
  it('accepts amounts the database accepts', () => {
    expect(isWithdrawAmount('5')).toBe(true);
    expect(isWithdrawAmount(' 10.123456 ')).toBe(true);
    expect(isWithdrawAmount('10.1234567')).toBe(false);
    expect(isWithdrawAmount('0')).toBe(false);
    expect(isWithdrawAmount('-5')).toBe(false);
    expect(isWithdrawAmount('1e3')).toBe(false);
  });

  it('names the reasons a withdrawal ended', () => {
    expect(endReasonKey('Cancelled by the user')).toBe('byYou');
    expect(endReasonKey('The email code expired')).toBe('codeExpired');
    expect(endReasonKey('Too many wrong email codes')).toBe('tooManyCodes');
    expect(endReasonKey('Something new')).toBeNull();
    expect(endReasonKey(null)).toBeNull();
  });

  it('knows the answers to an email code', () => {
    expect(['confirmed', 'wrong', 'expired', 'locked'].every(isCodeAnswer)).toBe(true);
    expect(isCodeAnswer('ok')).toBe(false);
    expect(isCodeAnswer(null)).toBe(false);
  });
});
