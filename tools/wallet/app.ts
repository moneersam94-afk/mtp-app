/**
 * The wallet window (task 1.3c): wallet.cmd starts this on the owner's computer. It starts the
 * local server (server.ts) and opens it in an Edge app window with its own clean profile: no
 * extensions, no sync, nothing from the internet. Each button runs the same steps as the
 * command line (actions.ts). The seed is typed for each operation, used in memory, and never
 * written anywhere. The server stops a few minutes after the window is closed.
 *
 *   node tools/wallet/app.ts            open the window
 *   node tools/wallet/app.ts --no-open  only print its address
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { english, generateMnemonic } from 'viem/accounts';

import {
  CONFIG_FILE,
  loadConfig,
  sendPreview,
  sendRun,
  status,
  sweepPreview,
  sweepRun,
  WALLET_DIR,
} from './actions.ts';
import { checkPool, deriveAddresses, parseBatch, shortFingerprint, formatUsdt } from './core.ts';
import {
  buildConfigFile,
  checkSameSeed,
  findBatchFiles,
  isFoundBatch,
  loadPools,
  nextFrom,
  poolSql,
  readSeed,
} from './helpers.ts';
import { createWalletServer, type Handler } from './server.ts';

const ROOT = resolve(WALLET_DIR, '../..');
const POOLS_DIR = join(WALLET_DIR, 'pools');
/** Where pool files may be: the project folder (the command line writes there) and pools/. */
const POOL_DIRS = [ROOT, WALLET_DIR, POOLS_DIR];
/** Where the browser saves a batch from the admin panel, then the project folder. */
const BATCH_DIRS = [join(homedir(), 'Downloads'), ROOT];
const UI = join(WALLET_DIR, 'ui');

const text = (body: Record<string, unknown>, key: string) =>
  typeof body[key] === 'string' ? body[key] : '';

function configFile() {
  if (!existsSync(CONFIG_FILE)) return { configured: false };
  const raw = JSON.parse(readFileSync(CONFIG_FILE, 'utf8')) as Record<string, unknown>;
  try {
    const config = loadConfig();
    return {
      configured: Boolean(config.gasAddress && config.payoutAddress),
      vault: config.vault,
      rpcs: config.rpcs,
      minSweep: String(raw.minSweep ?? ''),
      gasAddress: config.gasAddress ?? null,
      payoutAddress: config.payoutAddress ?? null,
    };
  } catch (error) {
    return { configured: false, problem: error instanceof Error ? error.message : String(error) };
  }
}

function batchFile(body: Record<string, unknown>) {
  const path = text(body, 'path');
  if (!isFoundBatch(path, BATCH_DIRS)) throw new Error('Choose a batch file from the list');
  return { path, content: readFileSync(path, 'utf8') };
}

let lastResults: string | null = null;

const handlers: Record<string, Handler> = {
  ping: async () => ({ ok: true }),
  config: async () => configFile(),
  setup: async (body) => {
    const seed = readSeed(text(body, 'seed'));
    const file = buildConfigFile(
      {
        vault: text(body, 'vault'),
        rpc1: text(body, 'rpc1'),
        rpc2: text(body, 'rpc2'),
        minSweep: text(body, 'minSweep'),
      },
      seed,
    );
    const { pool } = loadPools(POOL_DIRS);
    if (pool.length > 0) checkPool(seed, pool);
    writeFileSync(CONFIG_FILE, `${JSON.stringify(file, null, 2)}\n`);
    return { gasAddress: file.gasAddress, payoutAddress: file.payoutAddress };
  },
  newSeed: async () => ({ words: generateMnemonic(english, 256) }),
  status: async () => status(loadConfig()),
  pools: async () => {
    const { files, pool } = loadPools(POOL_DIRS);
    return { files, count: pool.length, next: nextFrom(pool) };
  },
  addresses: async (body) => {
    const seed = readSeed(text(body, 'seed'));
    const count = Number(text(body, 'count'));
    const config = loadConfig();
    checkSameSeed(seed, config);
    const { pool } = loadPools(POOL_DIRS);
    // New addresses only from the seed of the addresses already handed out.
    if (pool.length > 0) checkPool(seed, pool);
    const from = nextFrom(pool);
    const entries = deriveAddresses(seed, from, count);
    const to = from + entries.length - 1;
    mkdirSync(POOLS_DIR, { recursive: true });
    const file = join(POOLS_DIR, `pool-${from}-${to}.json`);
    writeFileSync(file, `${JSON.stringify(entries, null, 2)}\n`, { flag: 'wx' });
    return { file: `tools/wallet/pools/pool-${from}-${to}.json`, from, to, sql: poolSql(entries) };
  },
  sweepPreview: async () => sweepPreview(loadConfig(), loadPools(POOL_DIRS).pool),
  sweepRun: async (body, emit) =>
    sweepRun(
      loadConfig(),
      loadPools(POOL_DIRS).pool,
      readSeed(text(body, 'seed')),
      text(body, 'total'),
      emit,
    ),
  batches: async () =>
    findBatchFiles(BATCH_DIRS).map((found) => {
      try {
        const batch = parseBatch(readFileSync(found.path, 'utf8'));
        return {
          ...found,
          id: batch.id,
          count: batch.rows.length,
          total: formatUsdt(batch.totalUnits),
          fingerprint: shortFingerprint(batch.fingerprint),
        };
      } catch (error) {
        return { ...found, problem: error instanceof Error ? error.message : String(error) };
      }
    }),
  sendPreview: async (body) => {
    const config = loadConfig();
    if (!config.payoutAddress) throw new Error('Finish the setup first');
    return sendPreview(config, batchFile(body).content, config.payoutAddress);
  },
  sendRun: async (body, emit) => {
    const { path, content } = batchFile(body);
    const id = parseBatch(content).id;
    lastResults = join(dirname(path), `withdrawals-batch-${id}-results.csv`);
    return sendRun(
      loadConfig(),
      content,
      readSeed(text(body, 'seed')),
      text(body, 'total'),
      lastResults,
      emit,
    );
  },
  showResults: async () => {
    if (!lastResults || !existsSync(lastResults)) throw new Error('No results file yet');
    spawn('explorer.exe', [`/select,${lastResults}`], { detached: true, stdio: 'ignore' }).unref();
    return { ok: true };
  },
};

// The server stops when the window has been quiet a while (a hidden window pings once a minute).
const QUIET_MS = 3 * 60_000;
let lastPing = Date.now();
let running = 0;
for (const [name, handler] of Object.entries(handlers)) {
  handlers[name] = async (body, emit) => {
    lastPing = Date.now();
    running += 1;
    try {
      return await handler(body, emit);
    } finally {
      running -= 1;
      lastPing = Date.now();
    }
  };
}

const token = randomBytes(32).toString('base64url');
const files = {
  '/': { path: join(UI, 'index.html'), type: 'text/html; charset=utf-8' },
  '/app.js': { path: join(UI, 'app.js'), type: 'text/javascript; charset=utf-8' },
  '/style.css': { path: join(UI, 'style.css'), type: 'text/css; charset=utf-8' },
  '/messages.json': { path: join(UI, 'messages.json'), type: 'application/json; charset=utf-8' },
};
const server = createWalletServer({ token, handlers, files });

function openEdge(url: string): boolean {
  const edge = [
    process.env['ProgramFiles(x86)'],
    process.env.ProgramFiles,
    process.env.LOCALAPPDATA,
  ]
    .filter(Boolean)
    .map((base) => join(base as string, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
    .find((path) => existsSync(path));
  if (!edge) return false;
  spawn(
    edge,
    [
      `--app=${url}`,
      `--user-data-dir=${join(WALLET_DIR, '.edge-profile')}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-sync',
      '--window-size=1100,860',
    ],
    { detached: true, stdio: 'ignore' },
  ).unref();
  return true;
}

server.listen(0, '127.0.0.1', () => {
  const { port } = server.address() as { port: number };
  const url = `http://127.0.0.1:${port}/#${token}`;
  const say = (line: string) => process.stdout.write(`${line}\n`);
  say('King4Trade wallet is running on this computer only.');
  if (process.argv.includes('--no-open') || !openEdge(url))
    say(`Open this address in Edge: ${url}`);
  say('It stops by itself a few minutes after the wallet window is closed.');
  say('Do not close this window while money is being sent.');
  setInterval(() => {
    if (running === 0 && Date.now() - lastPing > QUIET_MS) process.exit(0);
  }, 10_000).unref();
});
