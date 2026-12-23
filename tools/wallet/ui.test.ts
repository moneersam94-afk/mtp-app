import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const messages = JSON.parse(readFileSync('tools/wallet/ui/messages.json', 'utf8')) as {
  ar: Record<string, string>;
  en: Record<string, string>;
  errors: [string, string][];
};
const script = readFileSync('tools/wallet/ui/app.js', 'utf8');
const page = readFileSync('tools/wallet/ui/index.html', 'utf8');

/** The Arabic for a message of the tool, as the window shows it (app.js, errorText). */
function arabic(message: string): string | null {
  for (const [pattern, text] of messages.errors) {
    const match = new RegExp(pattern).exec(message);
    if (match) return text.replace(/\$(\d)/g, (_, i: string) => match[Number(i)] ?? '');
  }
  return null;
}

describe('the wallet window texts', () => {
  it('exist in Arabic and English, every one', () => {
    expect(Object.keys(messages.ar).sort()).toEqual(Object.keys(messages.en).sort());
    for (const [key, text] of Object.entries(messages.ar)) expect(text.trim(), key).not.toBe('');
  });

  it('cover every key the page and the script use', () => {
    const used = new Set([
      ...[...page.matchAll(/data-t="([^"]+)"/g)].map((m) => m[1] as string),
      ...[...script.matchAll(/\bt\('([^']+)'/g)].map((m) => m[1] as string),
      ...['new', 'paid', 'rebroadcast', 'resend'].map((state) => `send.state.${state}`),
      ...['contractOk', 'poolOk', 'swept', 'alreadyPaid', 'sent', 'results'].map(
        (kind) => `event.${kind}`,
      ),
    ]);
    for (const key of used) expect(messages.ar[key], key).toBeDefined();
  });

  it('use Western digits only', () => {
    expect(JSON.stringify(messages)).not.toMatch(/[٠-٩]/);
  });

  it.each([
    'That is not a valid seed. Nothing was done.',
    'This seed is not the one saved in the setup. Nothing was signed.',
    'The total typed is not the total to send now (12.5). Nothing was sent.',
    'These addresses do not come from this seed: 2, 5. Nothing was done.',
    'provider 2: the contract code is not the official USDT. Nothing was signed.',
    'There is no pool file. Prepare the addresses first.',
    'The vault cannot be a deposit address',
    `#4: the transfer failed (0x${'a'.repeat(64)}). Stopped.`,
    `#4 (0x${'a'.repeat(64)}): the vault did not grow by the amount sent. Stopped.`,
    "Withdrawal 7 goes to the platform's own address. Nothing was sent.",
    'Withdrawal 7 was signed before with other details. Nothing was sent.',
    `Withdrawal 7: 0x${'a'.repeat(64)} is not on chain but its nonce 3 was used. Look it up on BscScan before anything else. Nothing was sent.`,
    'The providers disagree on the payout balance. Nothing was sent.',
    'The payout account does not hold enough USDT. Top it up from the vault first.',
    `7: the transfer failed (0x${'a'.repeat(64)}). Stopped; record it in the panel, then return it.`,
    'The batch file is cut short',
    'line 3: withdrawal 7 twice',
    'Choose a batch file from the list',
    'Finish the setup first',
    'vault must be a full 0x address',
    'rpcs must be two different https URLs',
    'minSweep must be a USDT amount, like "5"',
    'Two pool files give different addresses for #3',
    'Give a starting index of 0 or more and a count from 1 to 10000',
    'HTTP request failed.',
  ])('show "%s" in Arabic', (message) => {
    const text = arabic(message);
    expect(text).not.toBeNull();
    expect(text).toMatch(/[ء-ي]/);
  });

  it('keep the numbers of the message in the Arabic', () => {
    expect(
      arabic('The total typed is not the total to send now (12.5). Nothing was sent.'),
    ).toContain('12.5');
    expect(arabic("Withdrawal 7 goes to the platform's own address. Nothing was sent.")).toContain(
      '7',
    );
  });

  it('never let the page load anything from the internet', () => {
    expect(page).not.toMatch(/(src|href)="https?:/);
    expect(script).not.toMatch(/fetch\(['`]https?:/);
    expect(script).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  });

  it('never keep the seed: its box is emptied before the call, and never stored', () => {
    expect(script).not.toMatch(/(localStorage|sessionStorage)\.setItem\([^)]*(seed|words)/i);
    expect(script).toMatch(/spellcheck: 'false'/);
    for (const match of script.matchAll(/const words = seed\.value;\n\s*seed\.value = '';/g))
      expect(match[0]).toBeTruthy();
    expect([...script.matchAll(/const words = seed\.value;/g)].length).toBe(
      [...script.matchAll(/const words = seed\.value;\n\s*seed\.value = '';/g)].length,
    );
  });
});
