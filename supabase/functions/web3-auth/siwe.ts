import { getAddress, recoverMessageAddress, type Hex } from 'viem';
import { createSiweMessage, parseSiweMessage } from 'viem/siwe';

export function walletMessage(
  address: string,
  origin: string,
  nonce: string,
  link: boolean,
  now: Date,
) {
  return createSiweMessage({
    address: getAddress(address.toLowerCase()),
    chainId: 56,
    domain: new URL(origin).host,
    uri: origin + '/',
    version: '1',
    nonce,
    issuedAt: now,
    expirationTime: new Date(now.getTime() + 5 * 60_000),
    statement: link ? 'Verify your wallet for your King4Trade account.' : 'Sign in to King4Trade.',
  });
}

export async function validWalletProof(
  message: string,
  signature: Hex,
  address: string,
  origin: string,
  nonce: string,
  now: Date,
) {
  try {
    const parsed = parseSiweMessage(message);
    if (
      parsed.domain !== new URL(origin).host ||
      parsed.uri !== origin + '/' ||
      parsed.chainId !== 56 ||
      parsed.version !== '1' ||
      parsed.nonce !== nonce ||
      !parsed.address ||
      parsed.address.toLowerCase() !== address.toLowerCase() ||
      !parsed.issuedAt ||
      parsed.issuedAt > now ||
      !parsed.expirationTime ||
      parsed.expirationTime <= now ||
      parsed.expirationTime.getTime() - parsed.issuedAt.getTime() > 5 * 60_000
    )
      return false;
    return (
      (await recoverMessageAddress({ message, signature })).toLowerCase() === address.toLowerCase()
    );
  } catch {
    return false;
  }
}
