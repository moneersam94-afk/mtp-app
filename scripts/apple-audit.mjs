/**
 * Runs the owner's Apple audit tool (docs/design/APPLE.md) on the production build.
 *
 * The tool is extracted from that document into an ignored folder on every run, and each
 * part must match the checksum written next to it. So the document stays the only source,
 * the tool cannot be edited quietly, and no hooks are installed in the project.
 *
 * Usage: pnpm audit:apple   (after pnpm build)
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const SOURCE = 'docs/design/APPLE.md';
// The tool expects to live exactly two levels below the project root.
const TARGET = path.join('.cache', 'apple');
const PARTS = ['hooks/lib.mjs', 'tools/apple-audit.mjs', 'tools/page-checks.mjs'];
const PORT = 3101;
const ORIGIN = `http://localhost:${PORT}`;
// One screen of each kind, in both languages. Every screen shares the same frame.
const ROUTES = ['/demo', '/en/real', '/account', '/en/demo/nothing-here', '/design', '/en/design'];

function extract() {
  const text = readFileSync(SOURCE, 'utf8').replaceAll('\r\n', '\n');
  rmSync(TARGET, { recursive: true, force: true });

  for (const name of PARTS) {
    const start = text.indexOf(`<!-- apple:file path="${name}" sha256="`);
    if (start < 0) throw new Error(`${name} was not found in ${SOURCE}`);
    const section = text.slice(start, text.indexOf('<!-- apple:end-file -->', start));
    const expected = /sha256="([0-9a-f]{64})"/.exec(section)?.[1];
    const open = '\n~~~~~js\n';
    const body = section.slice(section.indexOf(open) + open.length, section.lastIndexOf('~~~~~\n'));
    const actual = createHash('sha256').update(body).digest('hex');
    if (actual !== expected) throw new Error(`${name} does not match its checksum`);

    const file = path.join(TARGET, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, body);
  }
  writeFileSync(
    path.join(TARGET, 'config.json'),
    JSON.stringify({ url: ORIGIN, routes: ROUTES }, null, 2),
  );
}

async function isUp() {
  try {
    return (await fetch(`${ORIGIN}${ROUTES[0]}`)).ok;
  } catch {
    return false;
  }
}

extract();
if (await isUp()) throw new Error(`Port ${PORT} is already in use; another build would be audited`);

const next = path.join('node_modules', 'next', 'dist', 'bin', 'next');
const server = spawn(
  process.execPath,
  [next, 'start', '--hostname', 'localhost', '--port', String(PORT)],
  { stdio: ['ignore', 'ignore', 'inherit'] },
);

let status = 1;
try {
  let up = false;
  for (let attempt = 0; attempt < 60 && !up && server.exitCode === null; attempt += 1) {
    up = await isUp();
    if (!up) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!up) throw new Error('The production server did not start. Run pnpm build first.');

  const tool = path.join(TARGET, 'tools', 'apple-audit.mjs');
  const report = path.join('.cache', 'apple-report.md');
  status =
    spawnSync(process.execPath, [tool, ORIGIN, '--out', report], { stdio: 'inherit' }).status ?? 1;
} finally {
  server.kill();
}
process.exit(status);
