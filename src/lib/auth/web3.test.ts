import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WalletConnection } from '@/lib/wallet/web3';
import { proveWallet } from './web3';

const { signWalletMessage, setSession } = vi.hoisted(() => ({
  signWalletMessage: vi.fn(),
  setSession: vi.fn(),
}));
vi.mock('@/lib/wallet/web3', () => ({ signWalletMessage }));
vi.mock('@/lib/supabase/browser', () => ({
  supabaseBrowser: () => ({ auth: { setSession } }),
}));
vi.mock('@/lib/supabase/env', () => ({
  supabaseUrl: 'http://localhost',
  supabasePublishableKey: 'local',
}));
const wallet: WalletConnection = { address: '0xabc', provider: {} as WalletConnection['provider'] };
const request = vi.fn();
const challenge = { status: 'challenge', nonce: 'test', secret: 'test', message: 'test' };
beforeEach(() => {
  vi.stubGlobal('fetch', request);
  request.mockResolvedValueOnce(Response.json(challenge));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  vi.useRealTimers();
});

describe('wallet authentication boundaries', () => {
  it('requires CAPTCHA before issuing a challenge', async () => {
    expect(await proveWallet(wallet, 'login')).toBe('human');
    expect(request).not.toHaveBeenCalled();
  });
  it('never verifies a late signature after a cancellation', async () => {
    const controller = new AbortController();
    const signing = Promise.withResolvers<string>();
    signWalletMessage.mockReturnValue(signing.promise);
    const pending = proveWallet(wallet, 'login', 'test', { signal: controller.signal });
    await vi.waitFor(() => expect(signWalletMessage).toHaveBeenCalledOnce());
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    signing.resolve('late');
    await signing.promise;
    expect(request).toHaveBeenCalledTimes(1);
    expect(setSession).not.toHaveBeenCalled();
  });
  it('bounds signing and ignores a suspended wallet returning after the deadline', async () => {
    vi.useFakeTimers();
    const signing = Promise.withResolvers<string>();
    signWalletMessage.mockReturnValue(signing.promise);
    const pending = proveWallet(wallet, 'login', 'test');
    const result = expect(pending).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(1);
    expect(signWalletMessage).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(150_000);
    await result;
    signing.resolve('late');
    await signing.promise;
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('waits for signature verification and a full Supabase session before success', async () => {
    signWalletMessage.mockResolvedValue('test');
    request.mockResolvedValueOnce(
      Response.json({ status: 'signedIn', access_token: 'test', refresh_token: 'test' }),
    );
    setSession.mockResolvedValue({ error: null });
    const progress = vi.fn();
    expect(await proveWallet(wallet, 'login', 'test', { progress })).toBe('signedIn');
    expect(progress.mock.calls.flat()).toEqual(['challenge', 'signing', 'verifying', 'session']);
    expect(setSession).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('fails closed on incomplete session responses', async () => {
    signWalletMessage.mockResolvedValue('test');
    request.mockResolvedValueOnce(Response.json({ status: 'signedIn' }));
    expect(await proveWallet(wallet, 'login', 'test')).toBe('failed');
    expect(setSession).not.toHaveBeenCalled();
  });
});
