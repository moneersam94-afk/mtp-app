export const TURNSTILE_TEST_SECRET = '1x0000000000000000000000000000000AA';

type TurnstileResult = { success?: boolean; hostname?: string; action?: string };

export function permitsTurnstileSecret(origin: string, secret: string) {
  const host = new URL(origin).hostname;
  return secret !== TURNSTILE_TEST_SECRET || host === 'localhost' || host === '127.0.0.1';
}

export function acceptedTurnstileResult(result: TurnstileResult, origin: string, secret: string) {
  if (result.success !== true || !permitsTurnstileSecret(origin, secret)) return false;
  // Cloudflare's dummy token has a fixed test response. A hosted origin must
  // use the real widget and match both the frontend hostname and the action.
  if (secret === TURNSTILE_TEST_SECRET) return true;
  return result.hostname === new URL(origin).hostname && result.action === 'web3-login';
}
