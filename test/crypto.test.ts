import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HEADER_LEN,
  TAG_LEN,
  buildHeader,
  chunkCount,
  cipherSize,
  decryptBuffer,
  decryptChunk,
  encryptBuffer,
  importAesKey,
  newFileKey,
  parseHeader,
  plainSizeFromCipher,
  randomBytes,
  encryptChunk,
  deriveRoot,
  newKdfParams,
} from '../web/src/lib/crypto.ts';

test('buffer roundtrip at chunk boundaries', async () => {
  const master = await importAesKey(randomBytes(32));
  for (const size of [0, 1, 99, 100, 101, 250, 1000]) {
    const data = randomBytes(size);
    const ct = await encryptBuffer(master, data, 100);
    assert.equal(ct.length, cipherSize(size, 100), `cipher size for ${size}`);
    assert.equal(plainSizeFromCipher(ct.length, 100), size);
    assert.deepEqual(await decryptBuffer(master, ct), data);
  }
});

test('wrong master key and tampering are rejected', async () => {
  const master = await importAesKey(randomBytes(32));
  const other = await importAesKey(randomBytes(32));
  const ct = await encryptBuffer(master, randomBytes(500), 100);
  await assert.rejects(decryptBuffer(other, ct));
  const t = ct.slice();
  t[HEADER_LEN + 5] ^= 1;
  await assert.rejects(decryptBuffer(master, t));
});

test('truncation at a chunk boundary is detected (last-chunk flag)', async () => {
  const master = await importAesKey(randomBytes(32));
  const ct = await encryptBuffer(master, randomBytes(300), 100); // 3 full chunks
  const truncated = ct.slice(0, HEADER_LEN + 2 * (100 + TAG_LEN));
  await assert.rejects(decryptBuffer(master, truncated));
});

test('random access chunk decrypt', async () => {
  const master = await importAesKey(randomBytes(32));
  const fk = await newFileKey();
  const h = await buildHeader(master, fk, 64);
  const parsed = await parseHeader(master, h);
  assert.equal(parsed.chunkSize, 64);
  const n = chunkCount(200, 64);
  const data = randomBytes(200);
  const chunks = [];
  for (let i = 0; i < n; i++) chunks.push(await encryptChunk(fk, i, i === n - 1, data.slice(i * 64, (i + 1) * 64)));
  // decrypt chunk 2 alone with the key recovered from the header
  assert.deepEqual(await decryptChunk(parsed.fk, 2, false, chunks[2]), data.slice(128, 192));
  // chunk swapped into another position fails
  await assert.rejects(decryptChunk(parsed.fk, 1, false, chunks[2]));
});

test('argon2id is deterministic per salt', async () => {
  const kdf = { ...newKdfParams(), m: 1024, t: 1 };
  const a = await deriveRoot('hasło', kdf);
  const b = await deriveRoot('hasło', kdf);
  const c = await deriveRoot('hasło2', kdf);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
});
