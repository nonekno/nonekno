/**
 * WebDAV backend: Nextcloud, ownCloud, Synology / QNAP WebDAV, Hetzner Storage Box,
 * Apache mod_dav, rclone serve webdav and others.
 *
 * Writes are atomic: data goes to .nk-tmp/<random> first and is moved into place
 * (MOVE with Overwrite). Large uploads are collected in a local temp file and sent
 * with a known length, since many servers refuse chunked request bodies. Folders that
 * become empty are not removed: a WebDAV DELETE of a folder deletes everything in it,
 * so pruning could race with a file being written there.
 */
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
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
import { FileSink } from './filesink.js';

export interface WebDavBackendConfig {
  type: 'webdav';
  /** The vault folder, e.g. https://cloud.example.com/remote.php/dav/files/me/vault */
  url: string;
  username?: string;
  password?: string;
}

const TMP = '.nk-tmp';
/** put() is for small objects (the index, previews; the server caps them at 64 MiB). */
const MAX_PUT = 64 * 1024 * 1024;

const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/');

export class WebDavBackend implements Backend {
  /** The vault folder, always ending with "/". */
  readonly root: URL;
  private readonly auth: string | null;
  /** Folders known to exist (relative to the root, "" = the root). */
  private dirs = new Set<string>();

  constructor(cfg: WebDavBackendConfig) {
    let u: URL;
    try {
      u = new URL(String(cfg.url ?? '').trim());
    } catch {
      throw new BackendConfigError('Invalid WebDAV address', 'davUrl');
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new BackendConfigError('Invalid WebDAV address', 'davUrl');
    if (u.username || u.password) throw new BackendConfigError('Put the user and password in their own fields', 'davUrl');
    u.search = '';
    u.hash = '';
    if (!u.pathname.endsWith('/')) u.pathname += '/';
    this.root = u;
    this.auth = cfg.username ? 'Basic ' + Buffer.from(`${cfg.username}:${cfg.password ?? ''}`).toString('base64') : null;
  }

  url(rel: string): URL {
    return new URL(encodePath(rel), this.root);
  }

  private send(method: string, url: URL, opts: { headers?: Record<string, string>; body?: Buffer | Readable; timeout?: number } = {}): Promise<HttpResponse> {
    const headers: Record<string, string> = { ...opts.headers };
    if (this.auth) headers.authorization = this.auth;
    return request({ method, url, headers, body: opts.body, timeout: opts.timeout });
  }

  private async fail(res: HttpResponse, what: string): Promise<never> {
    const body = await text(res).catch(() => '');
    if (res.status === 401) throw new BackendConfigError('Wrong WebDAV username or password', 'davAuth');
    if (res.status === 403) throw new BackendConfigError('Access denied', 'davAccess');
    if (res.status === 507) throw new Error('WebDAV: the storage is full');
    const msg = /<s:message>([^<]*)</.exec(body)?.[1] ?? body.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
    throw new Error(`WebDAV ${what}: ${res.status}${msg ? ` (${msg})` : ''}`);
  }

  /** Check the address and the login; create the vault folder if its parent exists. */
  async init(): Promise<void> {
    let res: HttpResponse;
    try {
      res = await this.send('PROPFIND', this.root, { headers: { depth: '0' }, timeout: 15_000 });
    } catch (e) {
      if (e instanceof HttpNetworkError) {
        throw new BackendConfigError(`Cannot connect to ${this.root.host} (${e.code})`, 'davConnect', { host: this.root.host, reason: e.code });
      }
      throw e;
    }
    if (res.status === 207) {
      const body = await text(res);
      // <D:collection/>, <d:collection xmlns:d="DAV:"/>, <collection></collection>…
      if (!/<([a-z0-9]+:)?collection[\s/>]/i.test(body)) throw new BackendConfigError('The address is a file, not a folder', 'davNotFolder');
      this.dirs.add('');
      return;
    }
    if (res.status === 404) {
      drain(res);
      const mk = await this.send('MKCOL', this.root);
      drain(mk);
      if (mk.status === 201) return void this.dirs.add('');
      if (mk.status === 409) throw new BackendConfigError('The folder above the vault folder does not exist', 'davParent');
      return this.fail(mk, 'create the vault folder');
    }
    if (res.status === 401 || res.status === 403) return this.fail(res, 'login');
    drain(res);
    // 200 / 405 / 501: a web server, but not WebDAV at this address.
    throw new BackendConfigError(`No WebDAV folder at this address (HTTP ${res.status})`, 'davNotDav', { status: res.status });
  }

  async get(key: string, range?: ByteRange): Promise<GetResult> {
    assertValidKey(key);
    const headers: Record<string, string> = range ? { range: `bytes=${range.start}-${range.end ?? ''}` } : {};
    const res = await this.send('GET', this.url(key), { headers });
    if (res.status === 206) {
      const cr = parseContentRange(res.headers['content-range']);
      if (!cr) throw new Error('WebDAV get: missing Content-Range');
      return { stream: res.body, ...cr };
    }
    if (res.status === 200) {
      // Without Content-Length (chunked), fall back to asking for the size.
      const size = res.headers['content-length'] !== undefined ? Number(res.headers['content-length']) : (await this.stat(key))?.size;
      if (size === undefined) throw new NotFoundError(key);
      let start: number, end: number;
      try {
        ({ start, end } = resolveRange(size, range));
      } catch (e) {
        res.body.destroy();
        throw e;
      }
      // A server that ignored the range sent the whole file: cut out the part asked for.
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
    if (res.headers['content-length'] !== undefined) return { size: Number(res.headers['content-length']) };
    // Some servers leave the length out of HEAD: ask with PROPFIND.
    const pf = await this.send('PROPFIND', this.url(key), {
      headers: { depth: '0', 'content-type': 'application/xml' },
      body: Buffer.from('<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getcontentlength/></d:prop></d:propfind>'),
    });
    if (pf.status === 404) {
      drain(pf);
      return null;
    }
    if (pf.status !== 207) return this.fail(pf, 'stat');
    const m = /getcontentlength[^>]*>\s*(\d+)\s*</i.exec(await text(pf));
    if (!m) throw new Error('WebDAV stat: no size');
    return { size: Number(m[1]) };
  }

  async delete(key: string): Promise<void> {
    assertValidKey(key);
    const res = await this.send('DELETE', this.url(key));
    drain(res);
    if (res.status !== 204 && res.status !== 200 && res.status !== 404) return this.fail(res, 'delete');
  }

  async put(key: string, body: Readable): Promise<void> {
    assertValidKey(key);
    const data = await readAll(body, MAX_PUT);
    await this.write(key, data, data.length);
  }

  /** Big uploads: collected in a local temp file, then sent with their length. */
  createUpload(id: string): Promise<UploadSink> {
    return FileSink.create(path.join(os.tmpdir(), 'nonekno-uploads'), id, async (file, key) => {
      assertValidKey(key);
      const { size } = await fs.stat(file);
      await this.write(key, () => createReadStream(file), size);
    });
  }

  /** Upload to .nk-tmp, then move into place (replacing what was there). */
  private async write(key: string, body: Buffer | (() => Readable), size: number): Promise<void> {
    await this.ensureDir(TMP);
    const tmp = `${TMP}/${randomBytes(12).toString('hex')}`;
    const put = await this.send('PUT', this.url(tmp), {
      headers: { 'content-type': 'application/octet-stream', 'content-length': String(size) },
      body: typeof body === 'function' ? body() : body,
      timeout: 10 * 60_000,
    });
    if (put.status !== 201 && put.status !== 204 && put.status !== 200) return this.fail(put, 'put');
    drain(put);
    try {
      const dir = key.includes('/') ? key.slice(0, key.lastIndexOf('/')) : '';
      await this.ensureDir(dir);
      let mv = await this.move(tmp, key);
      const ok = (s: number) => s === 201 || s === 204 || s === 200;
      if (!ok(mv.status) && mv.status !== 401) {
        // Maybe the folder went away meanwhile (removed by hand?): create it again, once.
        // Servers say so differently: 409 (Nextcloud), 403 (rclone), 500 (Apache).
        drain(mv);
        this.forgetDir(dir);
        await this.ensureDir(dir);
        mv = await this.move(tmp, key);
      }
      if (!ok(mv.status)) return this.fail(mv, 'move into place');
      drain(mv);
    } catch (e) {
      await this.send('DELETE', this.url(tmp)).then(drain, () => {});
      throw e;
    }
  }

  private move(from: string, to: string): Promise<HttpResponse> {
    return this.send('MOVE', this.url(from), { headers: { destination: this.url(to).href, overwrite: 'T' } });
  }

  private forgetDir(dir: string): void {
    for (const d of [...this.dirs]) if (d === dir || d.startsWith(dir + '/')) this.dirs.delete(d);
  }

  /** Create `dir` (relative to the root) and its parents, once per session. */
  private async ensureDir(dir: string): Promise<void> {
    if (!dir || this.dirs.has(dir)) return;
    const parts = dir.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const d = parts.slice(0, i).join('/');
      if (this.dirs.has(d)) continue;
      const res = await this.send('MKCOL', this.url(d + '/'));
      drain(res);
      // 405: already exists. Some servers answer 409/301 for an existing folder too; the MOVE will tell.
      if (res.status !== 201 && res.status !== 405 && res.status !== 301) {
        if (res.status === 401 || res.status === 403) return this.fail(res, 'create folder');
        if (res.status !== 409) throw new Error(`WebDAV create folder ${d}: ${res.status}`);
      }
      this.dirs.add(d);
    }
  }
}
