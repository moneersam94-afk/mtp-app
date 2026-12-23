import type { AddressInfo } from 'node:net';
import { request } from 'node:http';
import { readFileSync } from 'node:fs';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createWalletServer, toJson } from './server.ts';

const token = 'a'.repeat(43);
let release: () => void = () => {};
const calls: string[] = [];

const server = createWalletServer({
  token,
  files: { '/': { path: 'tools/wallet/ui/index.html', type: 'text/html; charset=utf-8' } },
  handlers: {
    ping: async () => ({ ok: true }),
    echo: async (body, emit) => {
      calls.push('echo');
      emit({ kind: 'step' });
      return { got: body.value, units: 10n ** 18n };
    },
    fail: async () => {
      throw new Error('Nothing was sent.');
    },
    slow: () => new Promise((resolve) => (release = () => resolve('slow done'))),
  },
});

let port = 0;
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => {
  server.close();
});

/** A raw request, so the test sets every header itself, as another program could. */
function send(options: {
  path: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{ status: number; text: string; headers: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path: options.path,
        method: options.method ?? 'POST',
        headers: options.headers,
      },
      (res) => {
        let text = '';
        res.on('data', (chunk: Buffer) => (text += chunk.toString()));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text, headers: res.headers }));
      },
    );
    req.on('error', reject);
    req.end(options.body);
  });
}

const good = () => ({
  host: `127.0.0.1:${port}`,
  origin: `http://127.0.0.1:${port}`,
  'content-type': 'application/json',
  'x-wallet-token': token,
});

describe('the wallet server', () => {
  it('runs an action for the window: its events, then its result, amounts kept whole', async () => {
    const res = await send({ path: '/api/echo', headers: good(), body: '{"value":"hi"}' });
    expect(res.status).toBe(200);
    expect(
      res.text
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line)),
    ).toEqual([
      { event: { kind: 'step' } },
      { result: { got: 'hi', units: '1000000000000000000' } },
    ]);
  });

  it('reports an error as the last line', async () => {
    const res = await send({ path: '/api/fail', headers: good(), body: '{}' });
    expect(JSON.parse(res.text.trim())).toEqual({ error: 'Nothing was sent.' });
  });

  it.each([
    ['another host name (a renamed web page)', { host: `evil.test:${port}` }],
    ['localhost instead of 127.0.0.1', { host: `localhost:${port}` }],
  ])('refuses %s, for files too', async (_name, change) => {
    for (const path of ['/', '/api/echo']) {
      const get = path === '/';
      const res = await send({
        path,
        method: get ? 'GET' : 'POST',
        headers: { ...good(), ...change },
        ...(get ? {} : { body: '{}' }),
      });
      expect(res.status, path).toBe(403);
    }
  });

  it.each([
    ['no token', { 'x-wallet-token': '' }],
    ['a wrong token', { 'x-wallet-token': 'b'.repeat(43) }],
    ['a shorter token', { 'x-wallet-token': 'a' }],
    ['another origin', { origin: 'https://evil.test' }],
    ['no origin', { origin: '' }],
    ['a form post', { 'content-type': 'text/plain' }],
  ])('refuses an action with %s, and runs nothing', async (_name, change) => {
    const before = calls.length;
    const res = await send({
      path: '/api/echo',
      headers: { ...good(), ...change },
      body: '{"value":1}',
    });
    expect(res.status).toBe(403);
    expect(calls.length).toBe(before);
  });

  it('refuses unknown actions, other methods and odd bodies', async () => {
    expect((await send({ path: '/api/constructor', headers: good(), body: '{}' })).status).toBe(
      404,
    );
    expect((await send({ path: '/api/echo', method: 'GET', headers: good() })).status).toBe(404);
    expect(
      (await send({ path: '/api/echo', method: 'PUT', headers: good(), body: '{}' })).status,
    ).toBe(405);
    expect((await send({ path: '/api/echo', headers: good(), body: '[1]' })).status).toBe(400);
    expect(
      (await send({ path: '/api/echo', headers: good(), body: 'x'.repeat(70_000) })).status,
    ).toBe(400);
  });

  it('serves only its own files, with headers that keep the page offline', async () => {
    const page = await send({ path: '/', method: 'GET', headers: { host: `127.0.0.1:${port}` } });
    expect(page.status).toBe(200);
    expect(page.text).toBe(readFileSync('tools/wallet/ui/index.html', 'utf8'));
    expect(page.headers['content-security-policy']).toContain("default-src 'none'");
    expect(page.headers['content-security-policy']).toContain("connect-src 'self'");
    expect(page.headers['cache-control']).toBe('no-store');
    for (const path of ['/../core.ts', '/wallet.config.json', '/index.html', '/%2e%2e/core.ts'])
      expect(
        (await send({ path, method: 'GET', headers: { host: `127.0.0.1:${port}` } })).status,
        path,
      ).toBe(404);
  });

  it('runs one action at a time; the window can still ping', async () => {
    const first = send({ path: '/api/slow', headers: good(), body: '{}' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const second = await send({ path: '/api/echo', headers: good(), body: '{}' });
    expect(second.status).toBe(409);
    expect(JSON.parse(second.text)).toEqual({ error: 'busy' });
    expect((await send({ path: '/api/ping', headers: good(), body: '{}' })).status).toBe(200);
    release();
    expect(JSON.parse((await first).text.trim())).toEqual({ result: 'slow done' });
    expect((await send({ path: '/api/echo', headers: good(), body: '{}' })).status).toBe(200);
  });
});

describe('toJson', () => {
  it('keeps big amounts whole', () => {
    expect(toJson({ units: 123456789012345678901234n })).toBe(
      '{"units":"123456789012345678901234"}',
    );
  });
});
