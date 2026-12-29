// SMB backend against a real server. Skipped unless NK_SMB_TEST is set, e.g.:
//   docker run -d --name nk-samba -p 127.0.0.1:1445:445 -e ACCOUNT_nkuser=nkpass -e UID_nkuser=1000 \
//     -e 'SAMBA_VOLUME_CONFIG_vault=[vault]; path=/shares/vault; valid users = nkuser; read only = no' servercontainers/samba
//   NK_SMB_TEST='smb://127.0.0.1:1445/vault|nkuser|nkpass' npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { SmbBackend, parseSmbAddress } from '../server/src/backends/smb.ts';
import { createBackend } from '../server/src/backends/index.ts';

const spec = process.env.NK_SMB_TEST;
const [base, username, password] = (spec ?? '').split('|');
const skip = !spec && 'set NK_SMB_TEST to run';
const dir = `nk-test-${randomBytes(4).toString('hex')}`;
let b: SmbBackend;

test('address parsing', () => {
  assert.deepEqual(parseSmbAddress('\\\\nas\\data\\vault\\x'), { host: 'nas', port: 445, share: 'data', dir: 'vault/x' });
  assert.deepEqual(parseSmbAddress('//192.168.1.5/data'), { host: '192.168.1.5', port: 445, share: 'data', dir: '' });
  assert.deepEqual(parseSmbAddress('smb://nas.local:1445/data/v'), { host: 'nas.local', port: 1445, share: 'data', dir: 'v' });
  assert.throws(() => parseSmbAddress('nas'));
  assert.throws(() => parseSmbAddress('\\\\nas\\data\\..\\x'));
});

before(async () => {
  if (skip) return;
  b = (await createBackend({ type: 'smb', address: `${base}/${dir}/vault`, username, password })) as SmbBackend;
});
after(async () => {
  await b?.close();
});

test('put / range get / stat / overwrite / delete', { skip }, async () => {
  const data = randomBytes(3 * 1024 * 1024 + 123);
  await b.put('d/ab/obj', Readable.from([data]));
  assert.deepEqual(await b.stat('d/ab/obj'), { size: data.length });
  const r = await b.get('d/ab/obj', { start: 1_000_000, end: 2_500_000 });
  assert.equal(r.size, data.length);
  assert.deepEqual(await buffer(r.stream), data.subarray(1_000_000, 2_500_001));
  assert.deepEqual(await buffer((await b.get('d/ab/obj')).stream), data);
  await b.put('d/ab/obj', Readable.from([Buffer.from('new')])); // replace existing
  assert.equal((await buffer((await b.get('d/ab/obj')).stream)).toString(), 'new');
  await b.delete('d/ab/obj');
  assert.equal(await b.stat('d/ab/obj'), null);
  await assert.rejects(b.get('d/ab/obj'), /Not found/);
  await b.delete('d/ab/obj'); // idempotent
});

test('parallel range reads (video seeking)', { skip }, async () => {
  const data = randomBytes(2 * 1024 * 1024);
  await b.put('d/cd/par', Readable.from([data]));
  const ranges = [[0, 99], [500_000, 900_000], [1_048_570, 1_048_590], [2 * 1024 * 1024 - 10, 2 * 1024 * 1024 - 1]];
  const got = await Promise.all(ranges.map(async ([s, e]) => buffer((await b.get('d/cd/par', { start: s, end: e })).stream)));
  ranges.forEach(([s, e], i) => assert.deepEqual(got[i], data.subarray(s, e + 1)));
  await b.delete('d/cd/par');
});

test('staged upload with rewind and commit', { skip }, async () => {
  const sink = await b.createUpload('u1');
  const a = randomBytes(2_000_000);
  const c = randomBytes(1_500_000);
  assert.equal(await sink.append(0, Readable.from([a]), 64 << 20), 2_000_000);
  assert.equal(await sink.append(2_000_000, Readable.from([randomBytes(10)]), 64 << 20), 2_000_010);
  assert.equal(await sink.append(2_000_000, Readable.from([c]), 64 << 20), 3_500_000); // retry rewinds
  await sink.commit('d/ef/big');
  assert.deepEqual(await buffer((await b.get('d/ef/big')).stream), Buffer.concat([a, c]));
  await b.delete('d/ef/big');
});

test('deleting the last file removes empty folders; writes recreate them', { skip }, async () => {
  await b.put('d/zz/a', Readable.from([Buffer.from('a')]));
  await b.put('d/zz/b', Readable.from([Buffer.from('b')]));
  const exists = (p: string) => (b as any).op((c: any) => c.stat(p)).then(() => true, () => false);
  const dir = (b as any).path('d/zz');
  await b.delete('d/zz/a');
  assert.equal(await exists(dir), true);
  await b.delete('d/zz/b');
  assert.equal(await exists(dir), false);
  assert.equal(await exists((b as any).path()), true, 'vault folder kept');
  await b.put('d/zz/c', Readable.from([Buffer.from('c')]));
  assert.equal((await b.stat('d/zz/c'))?.size, 1);
  await b.delete('d/zz/c');
});

test('wrong password and missing share give clear errors', { skip }, async () => {
  await assert.rejects(createBackend({ type: 'smb', address: base, username, password: 'wrong' }), (e: any) => e.code === 'smbAuth');
  const host = base.replace(/\/[^/]+$/, '');
  await assert.rejects(createBackend({ type: 'smb', address: `${host}/no-such-share`, username, password }), (e: any) => e.code === 'smbShare');
  await assert.rejects(createBackend({ type: 'smb', address: 'smb://127.0.0.1:1/x', username, password }), (e: any) => e.code === 'smbConnect');
});
