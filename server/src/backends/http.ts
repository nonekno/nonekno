/**
 * Minimal HTTP client for the S3 and WebDAV backends: node:http(s) gives full control
 * over Content-Length (S3 and many WebDAV servers refuse chunked uploads) and streams
 * response bodies, with keep-alive connections.
 */
import http from 'node:http';
import https from 'node:https';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { buffer } from 'node:stream/consumers';

const agents = {
  'http:': new http.Agent({ keepAlive: true, maxSockets: 16 }),
  'https:': new https.Agent({ keepAlive: true, maxSockets: 16 }),
};

export interface HttpResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Readable;
}

export interface HttpRequest {
  method: string;
  url: URL;
  headers?: Record<string, string>;
  /** A Buffer, or a stream with Content-Length given in `headers`. */
  body?: Buffer | Readable;
  /** Fail if no response headers arrive within this time (ms). Default 60 s. */
  timeout?: number;
}

/** Network failure (no HTTP response at all). */
export class HttpNetworkError extends Error {
  constructor(
    public code: string,
    msg: string,
  ) {
    super(msg);
  }
}

export function request(r: HttpRequest): Promise<HttpResponse> {
  const mod = r.url.protocol === 'https:' ? https : http;
  const agent = agents[r.url.protocol as keyof typeof agents];
  if (!agent) return Promise.reject(new HttpNetworkError('EPROTO', `Unsupported protocol ${r.url.protocol}`));
  const headers: Record<string, string> = { ...r.headers };
  if (Buffer.isBuffer(r.body)) headers['content-length'] = String(r.body.length);
  else if (!r.body && r.method !== 'GET' && r.method !== 'HEAD') headers['content-length'] ??= '0';
  return new Promise((resolve, reject) => {
    const req = mod.request(r.url, { method: r.method, headers, agent }, (res) => {
      req.setTimeout(0);
      resolve({ status: res.statusCode ?? 0, headers: res.headers, body: res });
    });
    req.setTimeout(r.timeout ?? 60_000, () => req.destroy(Object.assign(new Error('Request timed out'), { code: 'ETIMEDOUT' })));
    req.on('error', (e: any) => reject(new HttpNetworkError(String(e?.code ?? 'ENETWORK'), String(e?.message ?? e))));
    if (!r.body) req.end();
    else if (Buffer.isBuffer(r.body)) req.end(r.body);
    else pipeline(r.body, req).catch((e) => req.destroy(e));
  });
}

/** Read a (small) response body as text. */
export async function text(res: HttpResponse): Promise<string> {
  return (await buffer(res.body)).toString('utf8');
}

/** Throw the response away, keeping the connection reusable. */
export function drain(res: HttpResponse): void {
  res.body.resume();
}

/** Read a whole stream into memory, failing past `max` bytes. */
export async function readAll(body: Readable, max: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let n = 0;
  for await (const c of body) {
    n += c.length;
    if (n > max) throw Object.assign(new Error('Body too large'), { status: 413 });
    parts.push(c);
  }
  return Buffer.concat(parts);
}

/** "bytes 0-9/100" -> { start, end, size }. */
export function parseContentRange(h: string | string[] | undefined): { start: number; end: number; size: number } | null {
  const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(String(h ?? ''));
  return m ? { start: Number(m[1]), end: Number(m[2]), size: Number(m[3]) } : null;
}

/** Bytes [start, end] (inclusive) of a stream, for servers that ignore Range and send everything. */
export function sliceStream(body: Readable, start: number, end: number): Readable {
  let pos = 0;
  const out = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      const from = Math.max(0, start - pos);
      const to = Math.min(chunk.length, end + 1 - pos);
      pos += chunk.length;
      if (to > from) this.push(chunk.subarray(from, to));
      if (pos > end) {
        this.push(null);
        body.destroy();
      }
      cb();
    },
  });
  body.on('error', (e) => out.destroy(e));
  return body.pipe(out);
}
