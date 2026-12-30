/**
 * S3 and S3-compatible storage (AWS, Backblaze B2, Wasabi, Cloudflare R2, MinIO,
 * Garage, NAS object storage). Plain HTTP with AWS Signature V4, no SDK.
 *
 * Objects live under `<bucket>/<prefix>/<key>`. Large uploads are S3 multipart
 * uploads straight to the final key: each part the browser sends (8 MiB) becomes one
 * S3 part, nothing is staged on the server, and the object appears only when complete.
 */
import { createHash, createHmac } from 'node:crypto';
import { Readable } from 'node:stream';
import {
  type Backend,
  type ByteRange,
  type GetResult,
  type UploadSink,
  BackendConfigError,
  NotFoundError,
  RangeNotSatisfiableError,
  assertValidKey,
  resolveRange,
} from './types.js';
import { HttpNetworkError, type HttpResponse, drain, parseContentRange, readAll, request, sliceStream, text } from './http.js';
import { FileSink, PartTooLargeError } from './filesink.js';
import { createReadStream } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface S3BackendConfig {
  type: 's3';
  /** e.g. https://s3.eu-central-003.backblazeb2.com; empty = Amazon S3. */
  endpoint?: string;
  /** Default us-east-1 (MinIO and most compatible services accept it; R2 uses "auto"). */
  region?: string;
  bucket: string;
  /** Folder inside the bucket ("" = bucket root). */
  prefix?: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** https://endpoint/bucket/key instead of https://bucket.endpoint/key. Default: on for a custom endpoint, off for AWS. */
  pathStyle?: boolean;
}

const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
/** Parts of a plain put() (the index, previews): small objects go up in one request. */
const PUT_PART = 16 * 1024 * 1024;
const MAX_PART = 64 * 1024 * 1024;

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const hmac = (key: Buffer | string, data: string) => createHmac('sha256', key).update(data).digest();
/** RFC 3986 encoding as SigV4 wants it. */
export const uriEncode = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

export interface SignInput {
  method: string;
  url: URL;
  /** Headers to send and sign (lowercase names); host and x-amz-* are added. */
  headers: Record<string, string>;
  payloadHash: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  date?: Date;
  service?: string;
}

/** AWS Signature Version 4: returns the headers to send, with Authorization. */
export function signV4(s: SignInput): Record<string, string> {
  const amzDate = (s.date ?? new Date()).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const day = amzDate.slice(0, 8);
  const scope = `${day}/${s.region}/${s.service ?? 's3'}/aws4_request`;
  const headers: Record<string, string> = { ...s.headers, host: s.url.host, 'x-amz-content-sha256': s.payloadHash, 'x-amz-date': amzDate };
  const names = Object.keys(headers)
    .map((h) => h.toLowerCase())
    .sort();
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const canonicalHeaders = names.map((n) => `${n}:${String(lower[n]).trim().replace(/\s+/g, ' ')}\n`).join('');
  const signedHeaders = names.join(';');
  const query = [...s.url.searchParams.entries()]
    .map(([k, v]) => [uriEncode(k), uriEncode(v)])
    .sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const canonical = [s.method, s.url.pathname || '/', query, canonicalHeaders, signedHeaders, s.payloadHash].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac('AWS4' + s.secretAccessKey, day), s.region), s.service ?? 's3'), 'aws4_request');
  const signature = createHmac('sha256', key).update(toSign).digest('hex');
  return { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${s.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}` };
}

const xmlTag = (xml: string, tag: string) => new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml)?.[1];

export class S3Backend implements Backend {
  private readonly base: URL;
  /** Path of the endpoint without a trailing slash ("" for most). */
  private readonly basePath: string;
  private readonly bucketInHost: boolean;
  private readonly region: string;
  private readonly prefix: string;

  constructor(private readonly cfg: S3BackendConfig) {
    if (!cfg.bucket?.trim()) throw new BackendConfigError('Missing bucket name', 's3Bucket', { bucket: '' });
    if (!cfg.accessKeyId?.trim() || !cfg.secretAccessKey) throw new BackendConfigError('Missing access keys', 's3Keys');
    this.region = cfg.region?.trim() || 'us-east-1';
    const custom = cfg.endpoint?.trim();
    let base: URL;
    try {
      base = new URL(custom ? (/^https?:\/\//i.test(custom) ? custom : `https://${custom}`) : `https://s3.${this.region}.amazonaws.com`);
    } catch {
      throw new BackendConfigError('Invalid endpoint address', 's3Endpoint');
    }
    if (base.protocol !== 'https:' && base.protocol !== 'http:') throw new BackendConfigError('Invalid endpoint address', 's3Endpoint');
    this.bucketInHost = !(cfg.pathStyle ?? !!custom);
    if (this.bucketInHost) base.hostname = `${cfg.bucket.trim()}.${base.hostname}`;
    this.basePath = base.pathname.replace(/\/+$/, '');
    this.base = base;
    this.prefix = (cfg.prefix ?? '')
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean)
      .join('/');
    if (this.prefix.split('/').some((s) => s === '.' || s === '..')) throw new BackendConfigError('Invalid folder in the bucket', 's3Endpoint');
  }

  /** URL of an object (key relative to the prefix), or of the bucket when `key` is null. */
  url(key: string | null, query: Record<string, string> = {}): URL {
    const parts = [...(this.bucketInHost ? [] : [this.cfg.bucket.trim()])];
    if (key !== null) parts.push(...(this.prefix ? [this.prefix, key] : [key]).join('/').split('/'));
    const u = new URL(this.base);
    u.pathname = `${this.basePath}/${parts.map(uriEncode).join('/')}`;
    for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
    return u;
  }

  send(method: string, url: URL, opts: { headers?: Record<string, string>; body?: Buffer; timeout?: number } = {}): Promise<HttpResponse> {
    const headers = signV4({
      method,
      url,
      headers: opts.headers ?? {},
      payloadHash: opts.body ? sha256(opts.body) : EMPTY_SHA256,
      accessKeyId: this.cfg.accessKeyId.trim(),
      secretAccessKey: this.cfg.secretAccessKey,
      region: this.region,
    });
    return request({ method, url, headers, body: opts.body, timeout: opts.timeout });
  }

  /** An unexpected response: a clear error for configuration problems, a plain one otherwise. */
  async fail(res: HttpResponse, what: string): Promise<never> {
    const body = await text(res).catch(() => '');
    const code = xmlTag(body, 'Code') ?? String(res.status);
    if (code === 'InvalidAccessKeyId' || code === 'SignatureDoesNotMatch' || code === 'InvalidToken' || code === 'ExpiredToken') {
      throw new BackendConfigError('Wrong access key or secret key', 's3Auth');
    }
    if (code === 'NoSuchBucket') throw new BackendConfigError(`Bucket "${this.cfg.bucket}" does not exist`, 's3Bucket', { bucket: this.cfg.bucket });
    if (code === 'AuthorizationHeaderMalformed' || code === 'PermanentRedirect' || res.status === 301) {
      const region = xmlTag(body, 'Region') ?? res.headers['x-amz-bucket-region'];
      throw new BackendConfigError('Wrong region for this bucket', 's3Region', { region: String(region ?? '?') });
    }
    if (code === 'AccessDenied' || res.status === 403) throw new BackendConfigError('Access denied', 's3Access');
    throw new Error(`S3 ${what}: ${res.status} ${code}${xmlTag(body, 'Message') ? ` (${xmlTag(body, 'Message')})` : ''}`);
  }

  /** Check the bucket and the keys: list at most one object under the prefix. */
  async init(): Promise<void> {
    let res: HttpResponse;
    try {
      res = await this.send('GET', this.url(null, { 'list-type': '2', 'max-keys': '1', prefix: this.prefix ? this.prefix + '/' : '' }), { timeout: 15_000 });
    } catch (e) {
      if (e instanceof HttpNetworkError) {
        throw new BackendConfigError(`Cannot connect to ${this.base.host} (${e.code})`, 's3Connect', { host: this.base.host, reason: e.code });
      }
      throw e;
    }
    if (res.status !== 200) await this.fail(res, 'list');
    drain(res);
  }

  async get(key: string, range?: ByteRange): Promise<GetResult> {
    assertValidKey(key);
    const headers: Record<string, string> = range ? { range: `bytes=${range.start}-${range.end ?? ''}` } : {};
    const res = await this.send('GET', this.url(key), { headers });
    if (res.status === 206) {
      const cr = parseContentRange(res.headers['content-range']);
      if (!cr) throw new Error('S3 get: missing Content-Range');
      return { stream: res.body, ...cr };
    }
    if (res.status === 200) {
      const size = Number(res.headers['content-length']);
      const { start, end } = resolveRange(size, range);
      const stream = range && (start > 0 || end < size - 1) ? sliceStream(res.body, start, end) : res.body;
      return { stream, size, start, end };
    }
    if (res.status === 404) {
      drain(res);
      throw new NotFoundError(key);
    }
    if (res.status === 416) {
      drain(res);
      const st = await this.stat(key);
      if (!st) throw new NotFoundError(key);
      if (st.size === 0 && range?.start === 0) return { stream: Readable.from([]), size: 0, start: 0, end: -1 };
      throw new RangeNotSatisfiableError(st.size);
    }
    return this.fail(res, 'get');
  }

  async stat(key: string): Promise<{ size: number } | null> {
    assertValidKey(key);
    const res = await this.send('HEAD', this.url(key));
    drain(res);
    if (res.status === 404) return null;
    if (res.status !== 200) return this.fail(res, 'stat');
    return { size: Number(res.headers['content-length']) };
  }

  async delete(key: string): Promise<void> {
    assertValidKey(key);
    const res = await this.send('DELETE', this.url(key));
    if (res.status !== 204 && res.status !== 200 && res.status !== 404) return this.fail(res, 'delete');
    drain(res);
  }

  /** Small objects in one request; larger ones as a multipart upload. */
  async put(key: string, body: Readable): Promise<void> {
    assertValidKey(key);
    const it = chunks(body, PUT_PART)[Symbol.asyncIterator]();
    const first = await it.next();
    const second = first.done ? first : await it.next();
    if (second.done) {
      const res = await this.send('PUT', this.url(key), { body: first.done ? Buffer.alloc(0) : first.value });
      if (res.status !== 200) return this.fail(res, 'put');
      drain(res);
      return;
    }
    const up = await this.startMultipart(key);
    try {
      await up.part(first.value);
      await up.part(second.value);
      for (let n = await it.next(); !n.done; n = await it.next()) await up.part(n.value);
      await up.complete();
    } catch (e) {
      await up.abort();
      throw e;
    }
  }

  /** Large uploads (see UploadManager): a multipart upload to `key`, given when the upload begins. */
  async createUpload(id: string, key?: string): Promise<UploadSink> {
    // A client that doesn't name the key up front: stage locally, put() at the end.
    if (!key) return FileSink.create(path.join(os.tmpdir(), 'nonekno-uploads'), id, (file, k) => this.put(k, createReadStream(file)));
    assertValidKey(key);
    return new S3UploadSink(key, await this.startMultipart(key));
  }

  private async startMultipart(key: string): Promise<Multipart> {
    const res = await this.send('POST', this.url(key, { uploads: '' }));
    if (res.status !== 200) return this.fail(res, 'create multipart upload');
    const uploadId = xmlTag(await text(res), 'UploadId');
    if (!uploadId) throw new Error('S3: no UploadId');
    return new Multipart(this, key, uploadId);
  }
}

/** One S3 multipart upload; parts are numbered in the order added. */
class Multipart {
  readonly etags: string[] = [];

  constructor(
    private readonly s3: S3Backend,
    private readonly key: string,
    private readonly uploadId: string,
  ) {}

  /** Upload part number `n` (1-based; default: the next one), dropping any parts after it. */
  async part(data: Buffer, n = this.etags.length + 1): Promise<void> {
    const res = await this.s3.send('PUT', this.s3.url(this.key, { partNumber: String(n), uploadId: this.uploadId }), { body: data });
    if (res.status !== 200) return this.s3.fail(res, 'upload part');
    drain(res);
    const etag = res.headers.etag;
    if (!etag) throw new Error('S3: no ETag for a part');
    this.etags.length = n - 1;
    this.etags.push(String(etag));
  }

  async complete(): Promise<void> {
    const xml =
      '<CompleteMultipartUpload>' +
      this.etags.map((e, i) => `<Part><PartNumber>${i + 1}</PartNumber><ETag>${e.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</ETag></Part>`).join('') +
      '</CompleteMultipartUpload>';
    const res = await this.s3.send('POST', this.s3.url(this.key, { uploadId: this.uploadId }), {
      body: Buffer.from(xml),
      headers: { 'content-type': 'application/xml' },
      timeout: 10 * 60_000, // large objects take a while to assemble
    });
    if (res.status !== 200) return this.s3.fail(res, 'complete multipart upload');
    // An error can also come with status 200, in the body.
    const body = await text(res);
    if (/<Error>/.test(body)) throw new Error(`S3 complete multipart upload: ${xmlTag(body, 'Code')} ${xmlTag(body, 'Message') ?? ''}`);
  }

  async abort(): Promise<void> {
    try {
      const res = await this.s3.send('DELETE', this.s3.url(this.key, { uploadId: this.uploadId }));
      drain(res);
    } catch {
      /* best effort; a bucket lifecycle rule can clean up the rest */
    }
  }
}

/**
 * The browser's upload parts map one-to-one to S3 parts. A part re-sent after a failure
 * starts at the offset of an earlier part and replaces it and everything after it.
 */
class S3UploadSink implements UploadSink {
  /** Start offset of each part sent so far. */
  private offsets: number[] = [];
  private size = 0;

  constructor(
    private readonly key: string,
    private readonly mp: Multipart,
  ) {}

  async append(offset: number, body: Readable, maxBytes: number): Promise<number> {
    const idx = offset === this.size ? this.offsets.length : this.offsets.indexOf(offset);
    if (idx < 0) throw Object.assign(new Error('Parts can only be re-sent from where one started'), { status: 409 });
    let data: Buffer;
    try {
      data = await readAll(body, Math.min(maxBytes, MAX_PART));
    } catch (e: any) {
      if (e?.status === 413) throw new PartTooLargeError();
      throw e;
    }
    this.offsets.length = idx;
    this.size = offset;
    await this.mp.part(data, idx + 1);
    this.offsets.push(offset);
    this.size = offset + data.length;
    return this.size;
  }

  async commit(key: string): Promise<void> {
    if (key !== this.key) throw Object.assign(new Error('The upload was started for another key'), { status: 409 });
    if (!this.offsets.length) await this.mp.part(Buffer.alloc(0), 1);
    await this.mp.complete();
  }

  async abort(): Promise<void> {
    await this.mp.abort();
  }
}

/** Split a stream into Buffers of exactly `size` bytes (the last one shorter, never empty unless the stream is). */
export async function* chunks(body: Readable, size: number): AsyncGenerator<Buffer> {
  let parts: Buffer[] = [];
  let n = 0;
  for await (const c of body as AsyncIterable<Buffer>) {
    let chunk = Buffer.isBuffer(c) ? c : Buffer.from(c);
    while (n + chunk.length >= size) {
      const take = size - n;
      parts.push(chunk.subarray(0, take));
      yield Buffer.concat(parts);
      parts = [];
      n = 0;
      chunk = chunk.subarray(take);
    }
    if (chunk.length) {
      parts.push(chunk);
      n += chunk.length;
    }
  }
  if (n) yield Buffer.concat(parts);
}
