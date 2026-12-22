import { describe, expect, it } from 'vitest';

import { resultsCsv, shortFingerprint as toolFingerprint } from '../../../tools/wallet/core.ts';

import {
  batchFileName,
  isOpenStatus,
  parseTxidFile,
  readTxHash,
  shortFingerprint,
  withdrawalErrorKey,
} from './withdrawals';

const hash = (byte: string) => `0x${byte.repeat(32)}`;

describe('parseTxidFile', () => {
  it('reads the file the wallet tool writes', () => {
    const file = resultsCsv([
      { withdrawal: 31, hash: hash('ab') },
      { withdrawal: 32, hash: hash('cd') },
    ]);
    expect(parseTxidFile(file)).toEqual({
      ok: true,
      items: [
        { withdrawal_id: 31, tx_hash: hash('ab') },
        { withdrawal_id: 32, tx_hash: hash('cd') },
      ],
    });
  });

  it('accepts a pasted copy with Windows line ends, no last line end, or capitals', () => {
    const pasted = `withdrawal,tx_hash\r\n31,${hash('AB')}`;
    expect(parseTxidFile(pasted)).toEqual({
      ok: true,
      items: [{ withdrawal_id: 31, tx_hash: hash('ab') }],
    });
  });

  it.each([
    ['another header', `id,tx\n31,${hash('ab')}\n`, { problem: 'header', line: 1 }],
    ['no lines', 'withdrawal,tx_hash\n', { problem: 'empty' }],
    ['a short hash', `withdrawal,tx_hash\n31,0xabc\n`, { problem: 'line', line: 2 }],
    ['an extra column', `withdrawal,tx_hash\n31,${hash('ab')},1\n`, { problem: 'line', line: 2 }],
    ['an empty line', `withdrawal,tx_hash\n\n31,${hash('ab')}\n`, { problem: 'line', line: 2 }],
    ['a zero id', `withdrawal,tx_hash\n0,${hash('ab')}\n`, { problem: 'line', line: 2 }],
    [
      'the same withdrawal twice',
      `withdrawal,tx_hash\n31,${hash('ab')}\n31,${hash('cd')}\n`,
      { problem: 'duplicate', line: 3 },
    ],
    [
      'the same TxID twice',
      `withdrawal,tx_hash\n31,${hash('ab')}\n32,${hash('AB')}\n`,
      { problem: 'duplicate', line: 3 },
    ],
  ])('refuses %s, saying where', (_, text, problem) => {
    expect(parseTxidFile(text)).toEqual({ ok: false, ...problem });
  });
});

describe('readTxHash', () => {
  it('keeps a hash in lowercase and refuses anything else', () => {
    expect(readTxHash(` ${hash('AB')} `)).toBe(hash('ab'));
    expect(readTxHash(hash('ab').slice(0, -1))).toBeNull();
    expect(readTxHash(`${hash('ab')}0`)).toBeNull();
    expect(readTxHash('ab'.repeat(32))).toBeNull();
  });
});

describe('withdrawalErrorKey', () => {
  it.each([
    [{ code: 'PT409', hint: 'kyc' }, 'kycMissing'],
    [{ code: 'PT409', hint: 'user_paused' }, 'userPaused'],
    [{ code: 'PT409', hint: 'frozen' }, 'frozen'],
    [{ code: 'PT409', hint: 'security_hold' }, 'securityHold'],
    [{ code: 'PT409', hint: 'address_refused' }, 'addressRefused'],
    [{ code: 'PT409', hint: 'txid_used' }, 'txidUsed'],
    [{ code: 'PT409', hint: 'not_pending' }, 'withdrawalChanged'],
    [{ code: '22023', hint: 'reason' }, 'reason'],
    [{ code: '22023', hint: 'address_blocked' }, 'addressRefused'],
    [{ code: '22023', hint: 'txid_format' }, 'txidFormat'],
    [{ code: '22023', hint: 'too_many' }, 'tooManyChosen'],
    [{ code: '22023', hint: 'none_chosen' }, 'noneChosen'],
    [{ code: '22023' }, 'invalid'],
    [{ code: 'P0002', hint: 'unknown_user' }, 'unknownUser'],
    [{ code: 'P0002' }, 'notFound'],
    [{ code: '42501', message: 'A fresh two-factor code is required' }, 'freshCode'],
    [{ code: '42501', message: 'Permission required: withdrawals.manage' }, 'generic'],
    [null, 'generic'],
  ])('reads %j as %s', (error, key) => {
    expect(withdrawalErrorKey(error)).toBe(key);
  });
});

describe('batches', () => {
  it('show the fingerprint exactly as the wallet tool does', () => {
    const fingerprint = '0123456789abcdef' + 'f'.repeat(48);
    expect(shortFingerprint(fingerprint)).toBe(toolFingerprint(fingerprint));
    expect(shortFingerprint(fingerprint)).toBe('0123 4567 89ab cdef');
  });

  it('name the file after the batch', () => {
    expect(batchFileName(7)).toBe('withdrawals-batch-7.csv');
  });

  it('know the open statuses', () => {
    expect(isOpenStatus('in_batch')).toBe(true);
    expect(isOpenStatus('sent')).toBe(false);
  });
});
