/**
 * The local server behind the wallet window (task 1.3c). It listens on 127.0.0.1 only, serves
 * the window's own files from this computer, and answers the window alone:
 *   - the Host must be 127.0.0.1 with this port (a web page renamed to point here is refused);
 *   - every action needs the Origin of the window and the token made for this run, which only
 *     the window was given;
 *   - one action at a time, so two runs can never sign from the same journal together;
 *   - nothing loads from the internet: the page may only talk to this server.
 * It never logs a request: the seed passes through it, in memory only.
 */
import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

export type Handler = (
  body: Record<string, unknown>,
  emit: (event: unknown) => void,
) => Promise<unknown>;

export type StaticFile = { path: string; type: string };

const HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; " +
    "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

const MAX_BODY = 64 * 1024;

/** JSON with amounts kept whole: bigints become strings. */
export const toJson = (value: unknown) =>
  JSON.stringify(value, (_key, item: unknown) =>
    typeof item === 'bigint' ? item.toString() : item,
  );

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function end(res: ServerResponse, code: number, body = '') {
  res.writeHead(code, { ...HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(body);
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY) return null;
    chunks.push(chunk);
  }
  try {
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    return body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function createWalletServer(options: {
  token: string;
  handlers: Record<string, Handler>;
  files: Record<string, StaticFile>;
}) {
  let busy = false;

  return createServer(async (req, res) => {
    const port = req.socket.localPort;
    const origin = `http://127.0.0.1:${port}`;
    if (req.headers.host !== `127.0.0.1:${port}`) return end(res, 403, 'Wrong host');
    const path = (req.url ?? '/').split('?')[0] as string;

    if (req.method === 'GET') {
      const file = options.files[path];
      if (!file) return end(res, 404, 'Not found');
      res.writeHead(200, { ...HEADERS, 'Content-Type': file.type });
      return res.end(readFileSync(file.path));
    }
    if (req.method !== 'POST' || !path.startsWith('/api/')) return end(res, 405, 'Not allowed');
    if (
      req.headers.origin !== origin ||
      !sameText(String(req.headers['x-wallet-token'] ?? ''), options.token) ||
      !String(req.headers['content-type'] ?? '').startsWith('application/json')
    ) {
      return end(res, 403, 'Not the wallet window');
    }
    const name = path.slice('/api/'.length);
    const handler = Object.hasOwn(options.handlers, name) ? options.handlers[name] : undefined;
    if (!handler) return end(res, 404, 'Not found');
    const body = await readBody(req);
    if (!body) return end(res, 400, 'Bad request');

    const exclusive = name !== 'ping';
    if (exclusive && busy) {
      res.writeHead(409, { ...HEADERS, 'Content-Type': 'application/json' });
      return res.end(toJson({ error: 'busy' }));
    }
    if (exclusive) busy = true;
    // One JSON line per event, then the result or the error: the window shows a run as it goes.
    res.writeHead(200, { ...HEADERS, 'Content-Type': 'application/x-ndjson; charset=utf-8' });
    const line = (value: unknown) => res.write(`${toJson(value)}\n`);
    try {
      line({ result: await handler(body, (event) => line({ event })) });
    } catch (error) {
      line({ error: error instanceof Error ? error.message : String(error) });
    } finally {
      if (exclusive) busy = false;
      res.end();
    }
  });
}
