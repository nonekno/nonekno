/**
 * nonekno cryptography. Everything here runs in the browser; the server only
 * ever sees the outputs. See docs/FORMAT.md for the on-disk format.
 */
import { argon2id } from 'hash-wasm';

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();

// ---------------------------------------------------------------------------
// encoding helpers

export function toB64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromB64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return b;
}

export function randomId(bytes = 16): string {
  return [...randomBytes(bytes)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export function utf8(s: string): Uint8Array<ArrayBuffer> {
  return enc.encode(s) as Uint8Array<ArrayBuffer>;
}

export function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

// ---------------------------------------------------------------------------
// key derivation

export interface KdfParams {
  alg: 'argon2id';
  salt: string; // base64, 16 bytes
  m: number; // memory, KiB
  t: number; // iterations
  p: number; // parallelism
}

export function newKdfParams(): KdfParams {
  return { alg: 'argon2id', salt: toB64(randomBytes(16)), m: 64 * 1024, t: 3, p: 1 };
}

/** Argon2id(password) -> 32-byte root secret. */
export async function deriveRoot(password: string, kdf: KdfParams): Promise<Uint8Array<ArrayBuffer>> {
  if (kdf.alg !== 'argon2id') throw new Error('Unsupported KDF');
  const out = await argon2id({
    password: password.normalize('NFC'),
    salt: fromB64(kdf.salt),
    parallelism: kdf.p,
    iterations: kdf.t,
    memorySize: kdf.m,
    hashLength: 32,
    outputType: 'binary',
  });
  return new Uint8Array(out);
}

/** HKDF-SHA256 expand of a root secret into a purpose-bound 32-byte value. */
export async function hkdf(root: Uint8Array<ArrayBuffer>, info: string): Promise<Uint8Array<ArrayBuffer>> {
  const k = await subtle.importKey('raw', root, 'HKDF', false, ['deriveBits']);
  const bits = await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: utf8(info) }, k, 256);
  return new Uint8Array(bits);
}

export function importAesKey(raw: Uint8Array<ArrayBuffer>, extractable = false): Promise<CryptoKey> {
  return subtle.importKey('raw', raw, { name: 'AES-GCM' }, extractable, ['encrypt', 'decrypt']);
}

// ---------------------------------------------------------------------------
// small sealed blobs (profile config, vault key wrap)

export interface Sealed {
  iv: string;
  ct: string;
}

export async function seal(key: CryptoKey, plaintext: Uint8Array<ArrayBuffer>, aad: string): Promise<Sealed> {
  const iv = randomBytes(12);
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(aad) }, key, plaintext);
  return { iv: toB64(iv), ct: toB64(new Uint8Array(ct)) };
}

export async function unseal(key: CryptoKey, s: Sealed, aad: string): Promise<Uint8Array<ArrayBuffer>> {
  const pt = await subtle.decrypt({ name: 'AES-GCM', iv: fromB64(s.iv), additionalData: utf8(aad) }, key, fromB64(s.ct));
  return new Uint8Array(pt);
}

export async function sealJson(key: CryptoKey, value: unknown, aad: string): Promise<Sealed> {
  return seal(key, utf8(JSON.stringify(value)), aad);
}

export async function unsealJson<T>(key: CryptoKey, s: Sealed, aad: string): Promise<T> {
  return JSON.parse(dec.decode(await unseal(key, s, aad)));
}

// ---------------------------------------------------------------------------
// chunked file format ("NKF1")
//
//   header (68 bytes):
//     0   4  magic "NKF1"
//     4   4  chunk size (uint32 BE, plaintext bytes per chunk)
//     8  12  IV for the file-key wrap
//    20  48  AES-GCM(masterKey, fileKey[32]) incl. 16-byte tag, AAD = bytes 0..7
//   then chunks: AES-GCM(fileKey, chunk_i) = ciphertext || tag(16)
//     nonce_i = 7 zero bytes || uint32 BE i || last-flag (0x01 on the final chunk)
//   Every chunk but the last holds exactly `chunk size` plaintext bytes; the
//   last holds 0..chunk size bytes. An empty file is one empty final chunk.

export const MAGIC = utf8('NKF1');
export const HEADER_LEN = 68;
export const TAG_LEN = 16;
export const DEFAULT_CHUNK = 64 * 1024;

export function chunkNonce(i: number, last: boolean): Uint8Array<ArrayBuffer> {
  const n = new Uint8Array(12);
  new DataView(n.buffer).setUint32(7, i >>> 0);
  n[11] = last ? 1 : 0;
  return n;
}

export function chunkCount(plainSize: number, chunkSize: number): number {
  return Math.max(1, Math.ceil(plainSize / chunkSize));
}

export function cipherSize(plainSize: number, chunkSize: number): number {
  return HEADER_LEN + plainSize + chunkCount(plainSize, chunkSize) * TAG_LEN;
}

export function plainSizeFromCipher(ctSize: number, chunkSize: number): number {
  const body = ctSize - HEADER_LEN;
  if (body < TAG_LEN) throw new Error('Truncated file');
  const n = Math.ceil(body / (chunkSize + TAG_LEN));
  return body - n * TAG_LEN;
}

export interface FileKey {
  raw: Uint8Array<ArrayBuffer>;
  key: CryptoKey;
}

export async function newFileKey(): Promise<FileKey> {
  const raw = randomBytes(32);
  return { raw, key: await importAesKey(raw) };
}

export async function fileKeyFromRaw(raw: Uint8Array<ArrayBuffer>): Promise<FileKey> {
  return { raw, key: await importAesKey(raw) };
}

export async function buildHeader(master: CryptoKey, fk: FileKey, chunkSize = DEFAULT_CHUNK): Promise<Uint8Array<ArrayBuffer>> {
  const h = new Uint8Array(HEADER_LEN);
  h.set(MAGIC, 0);
  new DataView(h.buffer).setUint32(4, chunkSize);
  const iv = randomBytes(12);
  h.set(iv, 8);
  const wrapped = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: h.subarray(0, 8) }, master, fk.raw));
  h.set(wrapped, 20);
  return h;
}

export async function parseHeader(master: CryptoKey, h: Uint8Array<ArrayBuffer>): Promise<{ fk: FileKey; chunkSize: number }> {
  if (h.length < HEADER_LEN || MAGIC.some((b, i) => h[i] !== b)) throw new Error('Nie jest to plik nonekno');
  const chunkSize = new DataView(h.buffer, h.byteOffset).getUint32(4);
  const raw = new Uint8Array(
    await subtle.decrypt({ name: 'AES-GCM', iv: h.slice(8, 20), additionalData: h.slice(0, 8) }, master, h.slice(20, 68)),
  );
  return { fk: await fileKeyFromRaw(raw), chunkSize };
}

export async function encryptChunk(fk: FileKey, i: number, last: boolean, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: chunkNonce(i, last) }, fk.key, data));
}

export async function decryptChunk(fk: FileKey, i: number, last: boolean, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: chunkNonce(i, last) }, fk.key, data));
}

/** Encrypt an in-memory buffer (index, small objects) into the NKF1 format. */
export async function encryptBuffer(master: CryptoKey, data: Uint8Array<ArrayBuffer>, chunkSize = DEFAULT_CHUNK): Promise<Uint8Array<ArrayBuffer>> {
  const fk = await newFileKey();
  const parts: Uint8Array[] = [await buildHeader(master, fk, chunkSize)];
  const n = chunkCount(data.length, chunkSize);
  for (let i = 0; i < n; i++) {
    parts.push(await encryptChunk(fk, i, i === n - 1, data.slice(i * chunkSize, (i + 1) * chunkSize)));
  }
  return concat(parts);
}

export async function decryptBuffer(master: CryptoKey, ct: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const { fk, chunkSize } = await parseHeader(master, ct.slice(0, HEADER_LEN));
  const body = ct.length - HEADER_LEN;
  const n = Math.ceil(body / (chunkSize + TAG_LEN));
  if (n < 1) throw new Error('Truncated file');
  const out: Uint8Array[] = [];
  for (let i = 0; i < n; i++) {
    const s = HEADER_LEN + i * (chunkSize + TAG_LEN);
    out.push(await decryptChunk(fk, i, i === n - 1, ct.slice(s, Math.min(s + chunkSize + TAG_LEN, ct.length))));
  }
  return concat(out);
}

export function decodeUtf8(b: Uint8Array): string {
  return dec.decode(b);
}
