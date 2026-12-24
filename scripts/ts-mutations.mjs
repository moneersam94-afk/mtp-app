// Breaks the TypeScript that guards deposits on purpose, one change at a time, and checks
// that the unit tests notice every change (task 1.3). Same idea as db-mutations.mjs, for the
// chain watcher and the owner's wallet tool. Fast: it runs in the CI quality job.

import { execSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

const CHAIN = 'supabase/functions/_shared/chain.ts';
const WATCHER = 'supabase/functions/_shared/watcher.ts';
const WALLET = 'tools/wallet/core.ts';
const WINDOW = 'tools/wallet/helpers.ts';
const SERVER = 'tools/wallet/server.ts';
const TESTS = 'supabase/functions/_shared tools/wallet';

const mutations = [
  [
    'any contract counts as USDT',
    CHAIN,
    '  if (log.address.toLowerCase() !== USDT_BEP20.address) return null;\n',
    '',
  ],
  ['a removed log counts', CHAIN, '  if (log.removed) return null;\n', ''],
  [
    'a transfer to anyone counts',
    CHAIN,
    'if (!to || !ours.has(`0x${to}`)) return null;',
    'if (!to) return null;',
  ],
  [
    'one provider is enough',
    CHAIN,
    'const agreed = first.filter((deposit) => secondKeys.has(key(deposit)));',
    'const agreed = first;',
  ],
  [
    'a log outside the range counts',
    CHAIN,
    'if (deposit && deposit.blockNumber >= from && deposit.blockNumber <= to) {',
    'if (deposit) {',
  ],
  [
    'amounts are rounded up',
    CHAIN,
    'const micro = units / UNITS_PER_MICRO_USDT;',
    'const micro = (units + UNITS_PER_MICRO_USDT - 1n) / UNITS_PER_MICRO_USDT;',
  ],
  [
    'the newer finalized block is trusted',
    WATCHER,
    'primaryFinal < secondaryFinal ? primaryFinal : secondaryFinal',
    'primaryFinal > secondaryFinal ? primaryFinal : secondaryFinal',
  ],
  ['a dispute moves the cursor', WATCHER, '  if (disputed.length > 0) {', '  if (false) {'],
  [
    'logs are read before the provider has settled them',
    WATCHER,
    '(primaryFinal < secondaryFinal ? primaryFinal : secondaryFinal) - SETTLE_BLOCKS',
    '(primaryFinal < secondaryFinal ? primaryFinal : secondaryFinal)',
  ],
  [
    'a run goes on after another one moved the cursor',
    WATCHER,
    'if (!(await store.advance(from, to))) break;',
    'await store.advance(from, to);',
  ],
  [
    'the cursor passes deposits not saved yet',
    WATCHER,
    '    if (saved < agreed.length) break;\n',
    '',
  ],
  ['a run never ends', WATCHER, '    if (!hasTime()) break;\n', ''],
  [
    "a provider's error shows the key",
    CHAIN,
    "return [url, ...parts].reduce((clean, part) => clean.replaceAll(part, '***'), message);",
    'return message;',
  ],
  [
    'one provider may be used twice',
    WATCHER,
    'if (!primaryRpc || !secondaryRpc || primaryRpc === secondaryRpc) {',
    'if (!primaryRpc || !secondaryRpc) {',
  ],
  [
    'the contract code is not checked',
    WALLET,
    "    if (code === '0x' || keccak256(code as `0x${string}`) !== expectedCodeHash) {",
    "    if (code === '0x') {",
  ],
  [
    'the chain is not checked',
    WALLET,
    '    if ((await reader.chainId()) !== CHAIN_ID)',
    '    if (false)',
  ],
  [
    'a pool address from another seed is accepted',
    WALLET,
    '  if (wrong.length > 0) {',
    '  if (false) {',
  ],
  [
    'the vault may be the USDT contract',
    WALLET,
    '  if (vault.toLowerCase() === USDT_BEP20.address)',
    '  if (false)',
  ],
  [
    'a disputed balance is swept',
    WALLET,
    '    if (first !== second) disputed.push(entry);',
    '    if (false) disputed.push(entry);',
  ],
  [
    'gas comes from a deposit address',
    WALLET,
    'accountIndex: 1, addressIndex: 0',
    'accountIndex: 0, addressIndex: 0',
  ],
  // The wallet window (task 1.3c).
  ['any typed total confirms', WINDOW, 'if (typed.trim() !== total)', 'if (false)'],
  [
    'another seed is accepted',
    WINDOW,
    '(config.gasAddress && config.gasAddress !== gas) ||',
    '(config.gasAddress && false) ||',
  ],
  [
    'two pool files may disagree',
    WINDOW,
    'if (known !== undefined && known !== address)',
    'if (false)',
  ],
  [
    'the window may open any file',
    WINDOW,
    'return findBatchFiles(dirs).some((found) => found.path === path);',
    'return path.length > 0;',
  ],
  [
    'any host name reaches the server',
    SERVER,
    "if (req.headers.host !== `127.0.0.1:${port}`) return end(res, 403, 'Wrong host');",
    '',
  ],
  ['any origin may act', SERVER, '      req.headers.origin !== origin ||\n', ''],
  [
    'no token needed',
    SERVER,
    "      !sameText(String(req.headers['x-wallet-token'] ?? ''), options.token) ||\n",
    '',
  ],
  ['two actions at once', SERVER, 'if (exclusive && busy) {', 'if (false) {'],
];

const run = (command) => {
  try {
    execSync(command, { encoding: 'utf8', stdio: 'pipe' });
    return 0;
  } catch (error) {
    return error.status ?? 1;
  }
};
const testsPass = () => run(`pnpm exec vitest run ${TESTS}`) === 0;

if (!testsPass())
  throw new Error('The baseline does not pass; nothing can be learned from mutations.');

const lines = ['| Deliberate breakage (TypeScript) | Result |', '| --- | --- |'];
let survived = 0;
for (const [name, file, find, replace] of mutations) {
  const original = readFileSync(file, 'utf8');
  const count = original.split(find).length - 1;
  if (count !== 1) throw new Error(`"${name}": the piece to replace appears ${count} times`);
  writeFileSync(
    file,
    original.replace(find, () => replace),
  );
  let caught;
  try {
    caught = !testsPass();
  } finally {
    writeFileSync(file, original);
  }
  if (!caught) survived += 1;
  console.log(`${caught ? 'caught  ' : 'SURVIVED'} | ${name}`);
  lines.push(`| ${name} | ${caught ? 'caught' : 'SURVIVED'} |`);
}

if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
if (survived > 0) {
  console.log(`${survived} deliberate breakage(s) went unnoticed.`);
  process.exit(1);
}
console.log(`All ${mutations.length} deliberate breakages were caught.`);
