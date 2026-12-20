import { createClient } from '@supabase/supabase-js';
import { getAddress, type Hex } from 'viem';
import { validWalletProof, walletMessage } from './siwe.ts';
import { acceptedTurnstileResult, permitsTurnstileSecret } from './captcha.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const required = (name: string) => {
  const value = Deno.env.get(name);
  if (!value) throw new Error('Configuration missing');
  return value;
};
const random = (bytes: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
const digest = async (value: string) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))),
    (byte) => byte.toString(16).padStart(2, '0'),
  ).join('');
const options = {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
};

async function captchaPassed(token: unknown, origin: string) {
  if (typeof token !== 'string' || token.length === 0 || token.length > 2048) return false;
  const secret = required('WEB3_TURNSTILE_SECRET');
  if (!permitsTurnstileSecret(origin, secret)) return false;
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: new URLSearchParams({ secret, response: token }),
  });
  const result = (await response.json()) as {
    success?: boolean;
    hostname?: string;
    action?: string;
  };
  return acceptedTurnstileResult(result, origin, secret);
}

Deno.serve(async (request) => {
  const origin = request.headers.get('origin') ?? '';
  const origins = (Deno.env.get('WEB3_ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map((value) => value.trim());
  if (!origin || !origins.includes(origin)) return new Response(null, { status: 403 });
  const cors = {
    'access-control-allow-origin': origin,
    'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info',
    'access-control-allow-methods': 'POST, OPTIONS',
    'cache-control': 'no-store',
    vary: 'Origin',
  };
  const answer = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') return answer({ status: 'invalid' }, 405);
  try {
    const raw = await request.text();
    if (raw.length > 4096) return answer({ status: 'invalid' }, 400);
    const command = JSON.parse(raw) as Record<string, unknown>;
    const url = required('SUPABASE_URL');
    const anon = required('SUPABASE_ANON_KEY');
    const admin = createClient(url, required('SUPABASE_SERVICE_ROLE_KEY'), options);
    const guest = createClient(url, anon, options);
    let user: string | null = null;
    if (command.purpose === 'link') {
      const authorization = request.headers.get('authorization');
      if (!authorization?.startsWith('Bearer ')) return answer({ status: 'reauth' }, 401);
      const acting = createClient(url, anon, {
        ...options,
        global: { headers: { Authorization: authorization } },
      });
      const { data, error } = await acting.rpc('authorize_web3_change');
      if (error || typeof data !== 'string') return answer({ status: 'reauth' }, 403);
      user = data;
    } else if (command.purpose !== 'login') {
      return answer({ status: 'invalid' }, 400);
    }
    if (command.action === 'challenge') {
      if (typeof command.address !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(command.address))
        return answer({ status: 'invalid' }, 400);
      if (!user && !(await captchaPassed(command.captcha, origin)))
        return answer({ status: 'human' }, 403);
      const address = getAddress(command.address.toLowerCase());
      const nonce = random(16);
      const secret = random(32);
      const now = new Date();
      const message = walletMessage(address, origin, nonce, Boolean(user), now);
      const result = await admin.rpc('issue_web3_challenge', {
        p_nonce: nonce,
        p_secret_hash: await digest(secret),
        p_message: message,
        p_address: address.toLowerCase(),
        p_user: user,
      });
      return result.error
        ? answer({ status: 'failed' }, 500)
        : answer({ status: 'challenge', nonce, secret, message });
    }
    if (
      command.action !== 'verify' ||
      typeof command.nonce !== 'string' ||
      !/^[0-9a-f]{32}$/.test(command.nonce) ||
      typeof command.secret !== 'string' ||
      !/^[0-9a-f]{64}$/.test(command.secret) ||
      typeof command.signature !== 'string' ||
      !/^0x[0-9a-fA-F]{130}$/.test(command.signature)
    )
      return answer({ status: 'invalid' }, 400);
    const args = {
      p_nonce: command.nonce,
      p_secret_hash: await digest(command.secret),
      p_user: user,
    };
    const read = await admin.rpc('read_web3_challenge', args);
    const challenge = read.data?.[0] as { message: string; address: string } | undefined;
    if (!challenge || read.error) return answer({ status: 'expired' }, 409);
    if (
      !(await validWalletProof(
        challenge.message,
        command.signature as Hex,
        challenge.address,
        origin,
        command.nonce,
        new Date(),
      ))
    )
      return answer({ status: 'invalid' }, 400);
    const consumed = await admin.rpc('consume_web3_challenge', args);
    if (consumed.error) return answer({ status: 'failed' }, 500);
    const outcome = consumed.data as {
      status: string;
      user_id?: string;
      email?: string;
      address?: string;
    };
    if (outcome.status !== 'login') return answer({ status: outcome.status });
    if (!outcome.email || !outcome.user_id || !outcome.address)
      return answer({ status: 'failed' }, 500);
    // Generate and exchange a single-use Auth credential entirely inside the trusted gateway.
    // Never return the credential, email or other user's data to an unverified browser.
    const link = await admin.auth.admin.generateLink({ type: 'recovery', email: outcome.email });
    if (link.error || link.data.user.id !== outcome.user_id)
      return answer({ status: 'failed' }, 409);
    const login = await guest.auth.verifyOtp({
      type: 'recovery',
      token_hash: link.data.properties.hashed_token,
    });
    const session = login.data.session;
    if (login.error || !session || session.user.id !== outcome.user_id)
      return answer({ status: 'failed' }, 409);
    const claims = await guest.auth.getClaims(session.access_token);
    const sessionId = claims.data?.claims.session_id;
    if (typeof sessionId !== 'string') return answer({ status: 'failed' }, 500);
    const recorded = await admin.rpc('record_web3_session', {
      p_user: outcome.user_id,
      p_address: outcome.address,
      p_session: sessionId,
    });
    if (recorded.error || recorded.data !== true) {
      await admin.auth.admin.signOut(session.access_token, 'local');
      return answer({ status: 'failed' }, 409);
    }
    return answer({
      status: 'signedIn',
      access_token: session.access_token,
      refresh_token: session.refresh_token,
    });
  } catch {
    return answer({ status: 'failed' }, 500);
  }
});
