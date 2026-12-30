// WebDAV backend. Address handling runs always; the rest runs against a real server and
// is skipped unless NK_WEBDAV_TEST is set, e.g. with rclone or Apache mod_dav:
//   docker run -d --name nk-webdav -p 127.0.0.1:9200:8080 rclone/rclone serve webdav /data \
//     --addr :8080 --user nkdav --pass nkdav-secret
//   docker run -d --name nk-webdav2 -p 127.0.0.1:9201:80 -e AUTH_TYPE=Basic -e USERNAME=nkdav \
//     -e PASSWORD=nkdav-secret bytemark/webdav
//   NK_WEBDAV_TEST='http://127.0.0.1:9200|nkdav|nkdav-secret' npm test
// (In Git Bash on Windows prefix docker with MSYS_NO_PATHCONV=1.)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { WebDavBackend } from '../server/src/backends/webdav.ts';
import { createBackend } from '../server/src/backends/index.ts';
import { drain, request, sliceStream } from '../server/src/backends/http.ts';
import { UploadManager } from '../server/src/uploads.ts';

test('addresses: the vault folder always ends with a slash, keys are encoded', () => {
  const b = new WebDavBackend({ type: 'webdav', url: 'https://cloud.example.com/remote.php/dav/files/me/my vault' });
  assert.equal(b.root.href, 'https://cloud.example.com/remote.php/dav/files/me/my%20vault/');
  assert.equal(b.url('d/ab/x').href, 'https://cloud.example.com/remote.php/dav/files/me/my%20vault/d/ab/x');
  assert.throws(() => new WebDavBackend({ type: 'webdav', url: 'ftp://x/y' }), (e: any) => e.code === 'davUrl');
  assert.throws(() => new WebDavBackend({ type: 'webdav', url: 'not a url' }), (e: any) => e.code === 'davUrl');
  assert.throws(() => new WebDavBackend({ type: 'webdav', url: 'https://u:p@x/y' }), (e: any) => e.code === 'davUrl');
});

test('sliceStream: a range cut from a whole-file response', async () => {
  const data = randomBytes(1000);
  const parts = [data.subarray(0, 100), data.subarray(100, 650), data.subarray(650)];
  assert.deepEqual(await buffer(sliceStream(Readable.from(parts), 90, 700)), data.subarray(90, 701));
  assert.deepEqual(await buffer(sliceStream(Readable.from(parts), 0, 0)), data.subarray(0, 1));
  assert.deepEqual(await buffer(sliceStream(Readable.from(parts), 999, 999)), data.subarray(999));
});

const spec = process.env.NK_WEBDAV_TEST;
const [base, username, password] = (spec ?? '').split('|');
const skip = !spec && 'set NK_WEBDAV_TEST to run';
const dir = `nk-test-${randomBytes(4).toString('hex')}`;
let b: WebDavBackend;

before(async () => {
  if (skip) return;
  // The parent folder must exist; the vault folder itself is created.
  const parent = new WebDavBackend({ type: 'webdav', url: `${base}/${dir}`, username, password });
  await parent.init();
  b = (await createBackend({ type: 'webdav', url: `${base}/${dir}/vault`, username, password })) as WebDavBackend;
});
after(async () => {
  if (skip) return;
  const auth = 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64');
  drain(await request({ method: 'DELETE', url: new URL(`${base}/${dir}/`), headers: { authorization: auth } }));
});

test('put / range get / stat / overwrite / delete', { skip }, async () => {
  const data = randomBytes(3 * 1024 * 1024 + 123);
  await b.put('d/ab/obj', Readable.from([data]));
  assert.deepEqual(await b.stat('d/ab/obj'), { size: data.length });
  const r = await b.get('d/ab/obj', { start: 1_000_000, end: 2_500_000 });
  assert.deepEqual([r.size, r.start, r.end], [data.length, 1_000_000, 2_500_000]);
  assert.deepEqual(await buffer(r.stream), data.subarray(1_000_000, 2_500_001));
  const open = await b.get('d/ab/obj', { start: data.length - 10 });
  assert.deepEqual(await buffer(open.stream), data.subarray(data.length - 10));
  assert.deepEqual(await buffer((await b.get('d/ab/obj')).stream), data);
  await b.put('d/ab/obj', Readable.from([Buffer.from('new')])); // replace existing
  assert.equal((await buffer((await b.get('d/ab/obj')).stream)).toString(), 'new');
  await assert.rejects(b.get('d/ab/obj', { start: 100 }), /Range not satisfiable/);
  await b.delete('d/ab/obj');
  assert.equal(await b.stat('d/ab/obj'), null);
  await assert.rejects(b.get('d/ab/obj'), /Not found/);
  await b.delete('d/ab/obj'); // idempotent
});

test('top-level objects and empty objects', { skip }, async () => {
  await b.put('index.nkv', Readable.from([Buffer.from('index')]));
  assert.deepEqual(await b.stat('index.nkv'), { size: 5 });
  await b.put('d/00/empty', Readable.from([]));
  assert.deepEqual(await b.stat('d/00/empty'), { size: 0 });
  assert.equal((await buffer((await b.get('d/00/empty')).stream)).length, 0);
  const r = await b.get('d/00/empty', { start: 0 });
  assert.deepEqual([r.size, r.start, r.end], [0, 0, -1]);
  await b.delete('d/00/empty');
  await b.delete('index.nkv');
});

test('upload manager: parts, a re-sent part, commit by move', { skip }, async () => {
  const m = new UploadManager();
  const a = randomBytes(2_000_000);
  const c = randomBytes(1_500_000);
  const id = await m.begin('m1', b, 'd/ef/big');
  await m.part('m1', id, 0, Readable.from([a]));
  await m.part('m1', id, a.length, Readable.from([randomBytes(10)]));
  await m.part('m1', id, a.length, Readable.from([c])); // retry rewinds
  await m.complete('m1', id, 'd/ef/big', a.length + c.length);
  assert.deepEqual(await buffer((await b.get('d/ef/big')).stream), Buffer.concat([a, c]));
  await b.delete('d/ef/big');
});

test('parallel range reads (video seeking)', { skip }, async () => {
  const data = randomBytes(2 * 1024 * 1024);
  await b.put('d/cd/par', Readable.from([data]));
  const ranges = [[0, 99], [500_000, 900_000], [1_048_570, 1_048_590], [2 * 1024 * 1024 - 10, 2 * 1024 * 1024 - 1]];
  const got = await Promise.all(ranges.map(async ([s, e]) => buffer((await b.get('d/cd/par', { start: s, end: e })).stream)));
  ranges.forEach(([s, e], i) => assert.deepEqual(got[i], data.subarray(s, e + 1)));
  await b.delete('d/cd/par');
});

test('a folder removed by hand is created again on the next write', { skip }, async () => {
  await b.put('d/zz/a', Readable.from([Buffer.from('a')]));
  // Remove the whole folder behind the backend's back.
  const auth = 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64');
  const res = await request({ method: 'DELETE', url: b.url('d/zz/'), headers: { authorization: auth } });
  drain(res);
  assert.ok(res.status === 204 || res.status === 200, `rmdir: ${res.status}`);
  await b.put('d/zz/b', Readable.from([Buffer.from('b')]));
  assert.equal((await b.stat('d/zz/b'))?.size, 1);
  await b.delete('d/zz/b');
});

test('an existing vault folder opens again; a file address is refused', { skip }, async () => {
  await b.put('nonekno.vault', Readable.from([Buffer.from('{}')]));
  const again = await createBackend({ type: 'webdav', url: `${base}/${dir}/vault`, username, password });
  assert.deepEqual(await again.stat('nonekno.vault'), { size: 2 });
  await assert.rejects(createBackend({ type: 'webdav', url: `${base}/${dir}/vault/nonekno.vault`, username, password }), (e: any) => e.code === 'davNotFolder' || e.code === 'davNotDav');
  await b.delete('nonekno.vault');
});

test('wrong password, missing parent folder and no server give clear errors', { skip }, async () => {
  await assert.rejects(createBackend({ type: 'webdav', url: `${base}/${dir}/vault`, username, password: 'wrong' }), (e: any) => e.code === 'davAuth');
  await assert.rejects(createBackend({ type: 'webdav', url: `${base}/${dir}/no/such/vault`, username, password }), (e: any) => e.code === 'davParent');
  await assert.rejects(createBackend({ type: 'webdav', url: 'http://127.0.0.1:1/x', username, password }), (e: any) => e.code === 'davConnect');
});
