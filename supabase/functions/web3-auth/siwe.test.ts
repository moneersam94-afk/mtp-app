import { describe, expect, it } from 'vitest';
import { privateKeyToAccount } from 'viem/accounts';
import { validWalletProof, walletMessage } from './siwe.ts';

const owner = privateKeyToAccount(('0x' + '01'.repeat(32)) as `0x${string}`);
const stranger = privateKeyToAccount(('0x' + '02'.repeat(32)) as `0x${string}`);
const origin = 'https://king4trade.example';
const nonce = '0123456789abcdef0123456789abcdef';
const time = new Date('2026-01-01T00:00:00Z');
const message = walletMessage(owner.address, origin, nonce, false, time);

describe('server-issued SIWE proof', () => {
  it('accepts only the exact signed message, expected wallet, origin and nonce', async () => {
    const signature = await owner.signMessage({ message });
    expect(await validWalletProof(message, signature, owner.address, origin, nonce, time)).toBe(
      true,
    );
    expect(await validWalletProof(message, signature, stranger.address, origin, nonce, time)).toBe(
      false,
    );
    expect(
      await validWalletProof(
        message,
        signature,
        owner.address,
        'https://other.example',
        nonce,
        time,
      ),
    ).toBe(false);
    expect(
      await validWalletProof(message, signature, owner.address, origin, 'a'.repeat(32), time),
    ).toBe(false);
    expect(
      await validWalletProof(
        message,
        signature,
        owner.address,
        origin,
        nonce,
        new Date(time.getTime() + 300000),
      ),
    ).toBe(false);
    expect(
      await validWalletProof(
        message.replace('Chain ID: 56', 'Chain ID: 1'),
        signature,
        owner.address,
        origin,
        nonce,
        time,
      ),
    ).toBe(false);
    expect(
      await validWalletProof(
        walletMessage(owner.address, origin, nonce, true, time),
        signature,
        owner.address,
        origin,
        nonce,
        time,
      ),
    ).toBe(false);
  });
  it('rejects a signature by a different wallet', async () => {
    const signature = await stranger.signMessage({ message });
    expect(await validWalletProof(message, signature, owner.address, origin, nonce, time)).toBe(
      false,
    );
  });
});
