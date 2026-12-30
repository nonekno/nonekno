// S3 backend. Signing is checked against AWS's published example; the rest runs against
// a real server and is skipped unless NK_S3_TEST is set, e.g. with MinIO:
//   docker run -d --name nk-minio -p 127.0.0.1:9100:9000 -e MINIO_ROOT_USER=nkminio \
//     -e MINIO_ROOT_PASSWORD=nkminio-secret quay.io/minio/minio server /data
//   NK_S3_TEST='http://127.0.0.1:9100|nkminio|nkminio-secret' npm test
// The test creates its own bucket (nk-test-<random>) and removes it at the end.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { S3Backend, chunks, signV4, type S3BackendConfig } from '../server/src/backends/s3.ts';
import { createBackend } from '../server/src/backends/index.ts';
import { drain, text } from '../server/src/backends/http.ts';
import { UploadManager } from '../server/src/uploads.ts';

test('SigV4 matches the AWS example (GET object with a range)', () => {
  // https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html
  const h = signV4({
    method: 'GET',
    url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
    headers: { range: 'bytes=0-9' },
    payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    region: 'us-east-1',
    date: new Date('2013-05-24T00:00:00Z'),
  });
  assert.equal(
    h.authorization,
    'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, ' +
      'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, ' +
      'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
  );
});

test('object URLs: path style for custom endpoints, bucket in the host for AWS', () => {
  const keys = { accessKeyId: 'a', secretAccessKey: 'b' };
  const custom = new S3Backend({ type: 's3', endpoint: 'http://127.0.0.1:9000/', bucket: 'b1', prefix: '/my vault/', ...keys });
  assert.equal(custom.url('d/ab/x').href, 'http://127.0.0.1:9000/b1/my%20vault/d/ab/x');
  const aws = new S3Backend({ type: 's3', region: 'eu-central-1', bucket: 'b2', ...keys });
  assert.equal(aws.url('index.nkv').href, 'https://b2.s3.eu-central-1.amazonaws.com/index.nkv');
  const hostOnly = new S3Backend({ type: 's3', endpoint: 's3.example.com', bucket: 'b3', pathStyle: false, ...keys });
  assert.equal(hostOnly.url('k').href, 'https://b3.s3.example.com/k');
  assert.throws(() => new S3Backend({ type: 's3', bucket: '', ...keys }), (e: any) => e.code === 's3Bucket');
  assert.throws(() => new S3Backend({ type: 's3', bucket: 'x', accessKeyId: '', secretAccessKey: '' }), (e: any) => e.code === 's3Keys');
});

test('chunks: exact sizes, last one shorter', async () => {
  const data = randomBytes(25);
  const parts = [];
  for await (const c of chunks(Readable.from([data.subarray(0, 3), data.subarray(3, 17), data.subarray(17)]), 10)) parts.push(c);
  assert.deepEqual(parts.map((p) => p.length), [10, 10, 5]);
  assert.deepEqual(Buffer.concat(parts), data);
  const none = [];
  for await (const c of chunks(Readable.from([]), 10)) none.push(c);
  assert.equal(none.length, 0);
});

const spec = process.env.NK_S3_TEST;
const [endpoint, accessKeyId, secretAccessKey] = (spec ?? '').split('|');
const skip = !spec && 'set NK_S3_TEST to run';
const bucket = `nk-test-${randomBytes(4).toString('hex')}`;
const cfg: S3BackendConfig = { type: 's3', endpoint, bucket, prefix: 'vaults/one', accessKeyId, secretAccessKey };
let b: S3Backend;

before(async () => {
  if (skip) return;
  const admin = new S3Backend({ ...cfg, prefix: '' });
  const res = await admin.send('PUT', admin.url(null));
  assert.equal(res.status, 200, await text(res));
  b = (await createBackend(cfg)) as S3Backend;
});
after(async () => {
  if (skip || !b) return;
  // Empty the bucket, then remove it.
  const list = await b.send('GET', b.url(null, { 'list-type': '2' }));
  for (const k of (await text(list)).matchAll(/<Key>([^<]*)<\/Key>/g)) drain(await b.send('DELETE', new S3Backend({ ...cfg, prefix: '' }).url(k[1])));
  drain(await b.send('DELETE', b.url(null)));
});

test('put / range get / stat / overwrite / delete', { skip }, async () => {
  const data = randomBytes(3 * 1024 * 1024 + 123);
  await b.put('d/ab/obj', Readable.from([data]));
  assert.deepEqual(await b.stat('d/ab/obj'), { size: data.length });
  const r = await b.get('d/ab/obj', { start: 1_000_000, end: 2_500_000 });
  assert.equal(r.size, data.length);
  assert.equal(r.start, 1_000_000);
  assert.equal(r.end, 2_500_000);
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

test('empty objects', { skip }, async () => {
  await b.put('d/00/empty', Readable.from([]));
  assert.deepEqual(await b.stat('d/00/empty'), { size: 0 });
  assert.equal((await buffer((await b.get('d/00/empty')).stream)).length, 0);
  const r = await b.get('d/00/empty', { start: 0 });
  assert.deepEqual([r.size, r.start, r.end], [0, 0, -1]);
  await b.delete('d/00/empty');
});

test('a large put() goes up as a multipart upload', { skip }, async () => {
  const data = randomBytes(40 * 1024 * 1024 + 5); // > 2 parts of 16 MiB
  await b.put('d/mp/big', Readable.from([data.subarray(0, 7), data.subarray(7)]));
  assert.deepEqual(await b.stat('d/mp/big'), { size: data.length });
  assert.deepEqual(await buffer((await b.get('d/mp/big')).stream), data);
  await b.delete('d/mp/big');
});

test('staged upload: parts straight to the key, commit', { skip }, async () => {
  const MiB = 1024 * 1024;
  const sink = await b.createUpload('u1', 'd/ef/big');
  const p1 = randomBytes(6 * MiB);
  const p2 = randomBytes(6 * MiB);
  const p3 = randomBytes(123);
  assert.equal(await sink.append(0, Readable.from([p1]), 64 * MiB), 6 * MiB);
  assert.equal(await sink.append(6 * MiB, Readable.from([p2]), 64 * MiB), 12 * MiB);
  assert.equal(await sink.append(12 * MiB, Readable.from([p3]), 64 * MiB), 12 * MiB + 123);
  await assert.rejects(sink.append(5, Readable.from([p3]), 64 * MiB), /re-sent/);
  assert.equal(await b.stat('d/ef/big'), null, 'nothing visible before commit');
  await assert.rejects(sink.commit('d/ef/other'), /another key/);
  await sink.commit('d/ef/big');
  assert.deepEqual(await buffer((await b.get('d/ef/big')).stream), Buffer.concat([p1, p2, p3]));
  await b.delete('d/ef/big');

  const aborted = await b.createUpload('u2', 'd/ef/gone');
  await aborted.append(0, Readable.from([p3]), 64 * MiB);
  await aborted.abort();
  assert.equal(await b.stat('d/ef/gone'), null);
});

test('staged upload: a part sent again replaces the earlier one', { skip }, async (t) => {
  const MiB = 1024 * 1024;
  const sink = await b.createUpload('u3', 'd/ef/again');
  const p1 = randomBytes(6 * MiB);
  const p2 = randomBytes(100);
  await sink.append(0, Readable.from([p1]), 64 * MiB);
  await sink.append(6 * MiB, Readable.from([randomBytes(100)]), 64 * MiB);
  try {
    await sink.append(6 * MiB, Readable.from([p2]), 64 * MiB);
  } catch (e: any) {
    await sink.abort();
    // rclone serve s3 can't replace a part; AWS, MinIO and the others can.
    if (/NotImplemented/.test(String(e?.message))) return t.skip('this server cannot replace a part');
    throw e;
  }
  await sink.commit('d/ef/again');
  assert.deepEqual(await buffer((await b.get('d/ef/again')).stream), Buffer.concat([p1, p2]));
  await b.delete('d/ef/again');
});

test('parallel range reads (video seeking)', { skip }, async () => {
  const data = randomBytes(2 * 1024 * 1024);
  await b.put('d/cd/par', Readable.from([data]));
  const ranges = [[0, 99], [500_000, 900_000], [1_048_570, 1_048_590], [2 * 1024 * 1024 - 10, 2 * 1024 * 1024 - 1]];
  const got = await Promise.all(ranges.map(async ([s, e]) => buffer((await b.get('d/cd/par', { start: s, end: e })).stream)));
  ranges.forEach(([s, e], i) => assert.deepEqual(got[i], data.subarray(s, e + 1)));
  await b.delete('d/cd/par');
});

test('wrong keys, missing bucket and no server give clear errors', { skip }, async () => {
  await assert.rejects(createBackend({ ...cfg, secretAccessKey: 'wrong' }), (e: any) => e.code === 's3Auth');
  await assert.rejects(createBackend({ ...cfg, accessKeyId: 'nobody' }), (e: any) => e.code === 's3Auth');
  await assert.rejects(createBackend({ ...cfg, bucket: 'no-such-bucket-nk' }), (e: any) => e.code === 's3Bucket');
  await assert.rejects(createBackend({ ...cfg, endpoint: 'http://127.0.0.1:1' }), (e: any) => e.code === 's3Connect');
});

test('upload manager: key given up front goes straight to S3; without it, staged locally', { skip }, async () => {
  const MiB = 1024 * 1024;
  const m = new UploadManager();
  const a = randomBytes(6 * MiB);
  const c = randomBytes(1000);
  const id = await m.begin('m1', b, 'd/um/direct');
  await m.part('m1', id, 0, Readable.from([a]));
  await m.part('m1', id, a.length, Readable.from([c]));
  await m.complete('m1', id, 'd/um/direct', a.length + c.length);
  assert.deepEqual(await buffer((await b.get('d/um/direct')).stream), Buffer.concat([a, c]));
  const old = await m.begin('m1', b); // an older client
  await m.part('m1', old, 0, Readable.from([c]));
  await m.complete('m1', old, 'd/um/staged', c.length);
  assert.deepEqual(await buffer((await b.get('d/um/staged')).stream), c);
  await b.delete('d/um/direct');
  await b.delete('d/um/staged');
});
