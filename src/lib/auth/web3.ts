import { supabaseBrowser } from '@/lib/supabase/browser';
import { supabasePublishableKey, supabaseUrl } from '@/lib/supabase/env';
import { signWalletMessage, type WalletConnection } from '@/lib/wallet/web3';

export type Web3Status =
  'linked' | 'signedIn' | 'unlinked' | 'collision' | 'reauth' | 'human' | 'expired' | 'failed';

async function command(body: Record<string, unknown>) {
  const { data } = await supabaseBrowser().auth.getSession();
  const response = await fetch(supabaseUrl + '/functions/v1/web3-auth', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: supabasePublishableKey,
      ...(data.session && { Authorization: 'Bearer ' + data.session.access_token }),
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
): Promise<Web3Status> {
  const challenge = await command({
    action: 'challenge',
    purpose,
    address: wallet.address,
    captcha,
  });
  if (
    challenge.status !== 'challenge' ||
    !challenge.message ||
    !challenge.nonce ||
    !challenge.secret
  )
    return challenge.status as Web3Status;
  const signature = await signWalletMessage(wallet, challenge.message);
  const result = await command({
    action: 'verify',
    purpose,
    nonce: challenge.nonce,
    secret: challenge.secret,
    signature,
  });
  if (result.status === 'signedIn' && result.access_token && result.refresh_token) {
    const { error } = await supabaseBrowser().auth.setSession({
      access_token: result.access_token,
      refresh_token: result.refresh_token,
    });
    if (error) return 'failed';
  }
  return result.status as Web3Status;
}
