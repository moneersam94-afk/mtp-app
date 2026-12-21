import { supabaseBrowser } from '@/lib/supabase/browser';
import { supabasePublishableKey, supabaseUrl } from '@/lib/supabase/env';
import { signWalletMessage, type WalletConnection } from '@/lib/wallet/web3';
import { authMark } from './timing';

export type Web3Status =
  'linked' | 'signedIn' | 'unlinked' | 'collision' | 'reauth' | 'human' | 'expired' | 'failed';
export type ProofStage = 'challenge' | 'signing' | 'verifying' | 'session';

async function command(body: Record<string, unknown>, signal: AbortSignal) {
  // Only an authenticated link operation needs a bearer token.
  const session =
    body.purpose === 'link' ? (await supabaseBrowser().auth.getSession()).data.session : null;
  signal.throwIfAborted();
  const response = await fetch(supabaseUrl + '/functions/v1/web3-auth', {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      apikey: supabasePublishableKey,
      ...(session && { Authorization: 'Bearer ' + session.access_token }),
    },
    body: JSON.stringify(body),
  });
  return (await response.json()) as {
    status: string;
    nonce?: string;
    secret?: string;
    message?: string;
    access_token?: string;
    refresh_token?: string;
  };
}

export async function proveWallet(
  wallet: WalletConnection,
  purpose: 'link' | 'login',
  captcha?: string,
  { signal, progress }: { signal?: AbortSignal; progress?: (stage: ProofStage) => void } = {},
): Promise<Web3Status> {
  if (purpose === 'login' && !captcha) return 'human';
  const controller = new AbortController();
  const current = controller.signal;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let deadline = 0;
  function check() {
    if (deadline && Date.now() >= deadline)
      controller.abort(new DOMException('Timed out', 'TimeoutError'));
    current.throwIfAborted();
  }
  function stage(name: ProofStage, ms: number) {
    check();
    clearTimeout(timer);
    deadline = Date.now() + ms;
    timer = setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), ms);
    authMark('siwe-' + name);
    progress?.(name);
  }
  const abort = () => controller.abort();
  signal?.throwIfAborted();
  signal?.addEventListener('abort', abort);
  const interrupted = new Promise<never>((_, reject) => {
    current.addEventListener('abort', () => reject(current.reason), { once: true });
  });
  async function prove(): Promise<Web3Status> {
    stage('challenge', 35_000);
    const challenge = await command(
      { action: 'challenge', purpose, address: wallet.address, captcha },
      current,
    );
    check();
    if (
      challenge.status !== 'challenge' ||
      !challenge.message ||
      !challenge.nonce ||
      !challenge.secret
    )
      return challenge.status === 'human' || challenge.status === 'reauth'
        ? challenge.status
        : 'failed';
    stage('signing', 150_000);
    const signature = await signWalletMessage(wallet, challenge.message, current);
    stage('verifying', 35_000);
    const result = await command(
      {
        action: 'verify',
        purpose,
        nonce: challenge.nonce,
        secret: challenge.secret,
        signature,
      },
      current,
    );
    check();
    if (result.status === 'signedIn') {
      if (purpose !== 'login' || !result.access_token || !result.refresh_token) return 'failed';
      stage('session', 35_000);
      const { error } = await supabaseBrowser().auth.setSession({
        access_token: result.access_token,
        refresh_token: result.refresh_token,
      });
      check();
      if (error) return 'failed';
    }
    authMark('siwe-callback');
    return result.status as Web3Status;
  }
  try {
    return await Promise.race([prove(), interrupted]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}
