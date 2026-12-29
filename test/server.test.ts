import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import { createApp } from '../server/src/app.ts';

let base = '';
let server: Server;
let tmp = '';

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'nonekno-test-'));
  const app = await createApp({ dataDir: path.join(tmp, 'data'), allowedHosts: ['127.0.0.1'] });
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});

after(async () => {
  server.close();
  await fs.rm(tmp, { recursive: true, force: true });
});

async function mount(p: string) {
  const r = await fetch(`${base}/api/mounts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ backend: { type: 'local', path: p } }),
  });
  assert.equal(r.status, 201);
  return (await r.json()).mountId as string;
}

test('object put / range get / delete', async () => {
  const m = await mount(path.join(tmp, 'vault1'));
  const data = randomBytes(1000);
  let r = await fetch(`${base}/api/m/${m}/obj?key=d/ab/abc`, { method: 'PUT', body: data, headers: { 'Content-Type': 'application/octet-stream' } });
  assert.equal(r.status, 204);
  r = await fetch(`${base}/api/m/${m}/obj?key=d/ab/abc`, { headers: { Range: 'bytes=100-199' } });
  assert.equal(r.status, 206);
  assert.equal(r.headers.get('content-range'), 'bytes 100-199/1000');
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), data.subarray(100, 200));
  r = await fetch(`${base}/api/m/${m}/obj?key=d/ab/abc`, { headers: { Range: 'bytes=5000-' } });
  assert.equal(r.status, 416);
  r = await fetch(`${base}/api/m/${m}/obj?key=d/ab/abc`, { method: 'DELETE' });
  assert.equal(r.status, 204);
  r = await fetch(`${base}/api/m/${m}/obj?key=d/ab/abc`);
  assert.equal(r.status, 404);
});

test('path traversal keys are rejected', async () => {
  const m = await mount(path.join(tmp, 'vault2'));
  for (const key of ['../x', 'a/../../x', '/etc/passwd', 'a\\b', '..', 'a//b']) {
    const r = await fetch(`${base}/api/m/${m}/obj?key=${encodeURIComponent(key)}`);
    assert.equal(r.status, 400, key);
  }
});

test('chunked upload with part retry and commit', async () => {
  const dir = path.join(tmp, 'vault3');
  const m = await mount(dir);
  const { uploadId } = await (await fetch(`${base}/api/m/${m}/uploads`, { method: 'POST' })).json();
  const a = randomBytes(300);
  const b = randomBytes(200);
  const put = (off: number, body: Buffer) =>
    fetch(`${base}/api/m/${m}/uploads/${uploadId}?offset=${off}`, { method: 'PUT', body, headers: { 'Content-Type': 'application/octet-stream' } });
  assert.equal((await (await put(0, a)).json()).size, 300);
  assert.equal((await put(999, b)).status, 409); // gap
  assert.equal((await (await put(300, randomBytes(50))).json()).size, 350);
  assert.equal((await (await put(300, b)).json()).size, 500); // retry rewinds
  let r = await fetch(`${base}/api/m/${m}/uploads/${uploadId}/complete?key=d/xy/xyz`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ size: 500 }),
  });
  assert.equal(r.status, 204);
  assert.deepEqual(await fs.readFile(path.join(dir, 'd', 'xy', 'xyz')), Buffer.concat([a, b]));
  r = await fetch(`${base}/api/m/${m}/stat?key=d/xy/xyz`);
  assert.deepEqual(await r.json(), { size: 500 });
});

test('profiles require the auth token to change', async () => {
  const id = 'a'.repeat(32);
  const body = { id, name: 'Test', kdf: { alg: 'argon2id' }, config: { iv: 'x', ct: 'y' }, authToken: 'ff'.repeat(32) };
  let r = await fetch(`${base}/api/profiles`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal(r.status, 201);
  const p = await r.json();
  assert.equal(p.authHash, undefined);
  r = await fetch(`${base}/api/profiles/${id}`, { method: 'DELETE', headers: { 'X-Profile-Auth': '00'.repeat(32) } });
  assert.equal(r.status, 403);
  r = await fetch(`${base}/api/profiles/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'X-Profile-Auth': 'ff'.repeat(32) },
    body: JSON.stringify({ rev: 1, config: { iv: 'a', ct: 'b' } }),
  });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).rev, 2);
  r = await fetch(`${base}/api/profiles/${id}`, { method: 'DELETE', headers: { 'X-Profile-Auth': 'ff'.repeat(32) } });
  assert.equal(r.status, 204);
});

test('cross-origin writes and foreign Host headers are refused', async () => {
  let r = await fetch(`${base}/api/mounts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body: JSON.stringify({ backend: { type: 'local', path: tmp } }),
  });
  assert.equal(r.status, 403);
  const { request } = await import('node:http');
  const status = await new Promise<number>((resolve) => {
    const u = new URL(base);
    request({ host: u.hostname, port: u.port, path: '/api/profiles', headers: { Host: 'evil.example' } }, (res) => resolve(res.statusCode!)).end();
  });
  assert.equal(status, 403);
});

test('expired/unknown mount returns 410', async () => {
  const r = await fetch(`${base}/api/m/${'0'.repeat(48)}/stat?key=x`);
  assert.equal(r.status, 410);
});

test('NONEKNO_IDLE_TIMEOUT: minutes, -1 = never, invalid -> 15', async () => {
  const { parseIdleTimeout } = await import('../server/src/app.ts');
  assert.equal(parseIdleTimeout(undefined), 15);
  assert.equal(parseIdleTimeout(''), 15);
  assert.equal(parseIdleTimeout('30'), 30);
  assert.equal(parseIdleTimeout(' 0.5 '), 0.5);
  assert.equal(parseIdleTimeout('-1'), -1);
  for (const bad of ['0', '-5', 'abc', 'Infinity']) assert.equal(parseIdleTimeout(bad), 15);
});
