/**
 * SMB 2/3 backend (NAS shares: QNAP, Synology, Windows, Samba) using a pure
 * JavaScript client — no OS mount, no privileges, works inside any container.
 * Address formats: \\host\share\folder, //host/share/folder, smb://host:port/share/folder
 */
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { Client, SmbAuthError, SmbError, type StorageHandle } from '@clinth/smb3-client';
import {
  type Backend,
  type ByteRange,
  type GetResult,
  type UploadSink,
  BackendConfigError,
  NotFoundError,
  assertValidKey,
  resolveRange,
} from './types.js';
import { PartTooLargeError } from './filesink.js';

export interface SmbBackendConfig {
  type: 'smb';
  /** e.g. \\nas\share\vault */
  address: string;
  username: string;
  password: string;
  /** NTLM domain / workgroup; usually empty for a NAS. */
  domain?: string;
}

export interface SmbAddress {
  host: string;
  port: number;
  share: string;
  dir: string; // path inside the share, '' for the share root
}

const READ_CHUNK = 1024 * 1024;

export function parseSmbAddress(address: string): SmbAddress {
  let a = String(address ?? '').trim();
  a = a.replace(/^smb:/i, '').replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = a.split('/').filter(Boolean);
  if (parts.length < 2) {
    throw new BackendConfigError('Address must look like \\\\server\\share\\folder', 'smbAddress');
  }
  const [hostPort, share, ...rest] = parts;
  const m = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(hostPort);
  if (!m) throw new BackendConfigError('Invalid server address', 'smbAddress');
  const host = m[1].replace(/^\[|\]$/g, '');
  const port = m[2] ? Number(m[2]) : 445;
  if (!host || port < 1 || port > 65535) throw new BackendConfigError('Invalid server address', 'smbAddress');
  for (const seg of rest) {
    if (seg === '.' || seg === '..') throw new BackendConfigError('Invalid folder path', 'smbAddress');
  }
  return { host, port, share, dir: rest.join('/') };
}

const isCode = (e: unknown, ...codes: string[]) => e instanceof SmbError && !!e.code && codes.includes(e.code);
const isNetwork = (e: any) =>
  ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN'].includes(e?.code) ||
  /socket|closed|not connected/i.test(String(e?.message));

/** Turn connection/login failures into user-facing errors. */
function connectError(e: any, addr: SmbAddress): BackendConfigError {
  if (e instanceof SmbAuthError || e?.statusName === 'STATUS_LOGON_FAILURE') {
    return new BackendConfigError('Wrong NAS username or password', 'smbAuth');
  }
  if (e?.statusName === 'STATUS_BAD_NETWORK_NAME' || isCode(e, 'ENXIO')) {
    return new BackendConfigError(`Share "${addr.share}" not found`, 'smbShare', { share: addr.share });
  }
  if (e?.code === 'EACCES' || e?.statusName === 'STATUS_ACCESS_DENIED') {
    return new BackendConfigError('Access denied', 'smbAccess');
  }
  return new BackendConfigError(`Cannot connect to ${addr.host}:${addr.port} (${e?.code ?? e?.message ?? e})`, 'smbConnect', {
    host: `${addr.host}:${addr.port}`,
    reason: String(e?.code ?? e?.statusName ?? e?.message ?? e),
  });
}

export class SmbBackend implements Backend {
  private readonly addr: SmbAddress;
  private client: Client | null = null;
  private connecting: Promise<Client> | null = null;
  private dirs = new Set<string>();

  constructor(private readonly cfg: SmbBackendConfig) {
    if (!cfg.username) throw new BackendConfigError('Missing NAS username', 'smbAuth');
    this.addr = parseSmbAddress(cfg.address);
  }

  private newClient(): Client {
    return new Client({
      host: this.addr.host,
      port: this.addr.port,
      domain: this.cfg.domain ?? '',
      username: this.cfg.username,
      password: this.cfg.password ?? '',
      connectTimeout: 10_000,
      requestTimeout: 60_000,
    });
  }

  private conn(): Promise<Client> {
    if (this.client) return Promise.resolve(this.client);
    this.connecting ??= (async () => {
      const c = this.newClient();
      try {
        await c.connect();
      } catch (e) {
        throw connectError(e, this.addr);
      } finally {
        this.connecting = null;
      }
      this.client = c;
      return c;
    })();
    return this.connecting;
  }

  /** Run an operation; after a dropped connection, reconnect once and retry. */
  private async op<T>(fn: (c: Client) => Promise<T>): Promise<T> {
    const c = await this.conn();
    try {
      return await fn(c);
    } catch (e) {
      if (!isNetwork(e)) throw e;
      if (this.client === c) {
        this.client = null;
        c.abort();
      }
      return fn(await this.conn());
    }
  }

  /** Share-relative path of the vault folder or of an object key. */
  private path(key?: string): string {
    const segs = [this.addr.share, ...(this.addr.dir ? [this.addr.dir] : []), ...(key ? key.split('/') : [])];
    return segs.join('/');
  }

  async init(): Promise<void> {
    await this.conn();
    let st;
    try {
      // The share is only opened (TREE_CONNECT) on first use, so a bad share name shows up here.
      await this.mkdirs(this.path());
      st = await this.op((c) => c.stat(this.path()));
    } catch (e: any) {
      if (e instanceof BackendConfigError) throw e;
      if (e?.statusName === 'STATUS_BAD_NETWORK_NAME' || e?.code === 'ENXIO' || e?.code === 'EACCES') throw connectError(e, this.addr);
      throw e;
    }
    if (!st.isDirectory) throw new BackendConfigError('The path is not a folder', 'notDirectory');
  }

  /** mkdir -p for a share-relative directory path (share root always exists). */
  private async mkdirs(dirPath: string): Promise<void> {
    const segs = dirPath.split('/');
    for (let i = 2; i <= segs.length; i++) {
      const p = segs.slice(0, i).join('/');
      if (this.dirs.has(p)) continue;
      try {
        await this.op((c) => c.mkdir(p));
      } catch (e) {
        if (!isCode(e, 'EEXIST')) throw e;
      }
      this.dirs.add(p);
    }
  }

  private parentOf(p: string): string {
    return p.slice(0, p.lastIndexOf('/'));
  }

  async get(key: string, range?: ByteRange): Promise<GetResult> {
    assertValidKey(key);
    const p = this.path(key);
    let handle: StorageHandle;
    try {
      handle = await this.op((c) => c.openStorage(p, { read: true }));
    } catch (e) {
      if (isCode(e, 'ENOENT', 'ENOTDIR')) throw new NotFoundError(key);
      throw e;
    }
    let size: number;
    try {
      size = (await handle.stat()).size;
    } catch (e) {
      await handle.close().catch(() => {});
      throw e;
    }
    let start: number;
    let end: number;
    try {
      ({ start, end } = resolveRange(size, range));
    } catch (e) {
      await handle.close().catch(() => {});
      throw e;
    }
    let pos = start;
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      void handle.close().catch(() => {});
    };
    const stream = new Readable({
      highWaterMark: READ_CHUNK,
      async read() {
        try {
          if (pos > end) {
            this.push(null);
            close();
            return;
          }
          const len = Math.min(READ_CHUNK, end - pos + 1);
          const buf = await handle.read(pos, len);
          if (buf.length === 0) throw new Error('Unexpected end of file');
          pos += buf.length;
          this.push(buf);
        } catch (e) {
          this.destroy(e as Error);
        }
      },
      destroy(err, cb) {
        close();
        cb(err);
      },
    });
    return { stream, size, start, end };
  }

  /** Write a stream to a new file at `p` through an open handle. */
  private async writeStream(handle: StorageHandle, offset: number, body: Readable, max = Infinity): Promise<number> {
    // Coalesce small network chunks into ~1 MiB writes: one SMB round trip each.
    let pos = offset;
    let total = 0;
    let pending: Buffer[] = [];
    let pendingLen = 0;
    const flush = async () => {
      if (!pendingLen) return;
      const buf = pending.length === 1 ? pending[0] : Buffer.concat(pending, pendingLen);
      pending = [];
      pendingLen = 0;
      await handle.write(pos, buf);
      pos += buf.length;
    };
    for await (const chunk of body) {
      const b = chunk as Buffer;
      total += b.length;
      if (total > max) throw new PartTooLargeError();
      pending.push(b);
      pendingLen += b.length;
      if (pendingLen >= READ_CHUNK) await flush();
    }
    await flush();
    return pos;
  }

  /** Atomic-ish replace: write a temp file, then swap it in by rename. */
  private async swapIn(tmp: string, target: string): Promise<void> {
    try {
      await this.op((c) => c.rename(tmp, target));
    } catch (e) {
      if (!isCode(e, 'EEXIST')) throw e;
      await this.op((c) => c.rm(target)).catch((e2) => {
        if (!isCode(e2, 'ENOENT')) throw e2;
      });
      await this.op((c) => c.rename(tmp, target));
    }
  }

  async put(key: string, body: Readable): Promise<void> {
    assertValidKey(key);
    const target = this.path(key);
    const dir = this.parentOf(target);
    const tmp = `${target}.${randomBytes(6).toString('hex')}.tmp`;
    const handle = await this.inDir(dir, () => this.op((c) => c.openStorage(tmp, { write: true, create: true, truncate: true })));
    try {
      await this.writeStream(handle, 0, body);
    } catch (e) {
      await handle.close().catch(() => {});
      await this.op((c) => c.rm(tmp)).catch(() => {});
      throw e;
    }
    await handle.close();
    await this.inDir(dir, () => this.swapIn(tmp, target));
  }

  async stat(key: string): Promise<{ size: number } | null> {
    assertValidKey(key);
    try {
      const st = await this.op((c) => c.stat(this.path(key)));
      return { size: st.size };
    } catch (e) {
      if (isCode(e, 'ENOENT', 'ENOTDIR')) return null;
      throw e;
    }
  }

  async delete(key: string): Promise<void> {
    assertValidKey(key);
    const target = this.path(key);
    try {
      await this.op((c) => c.rm(target));
    } catch (e) {
      if (!isCode(e, 'ENOENT', 'ENOTDIR')) throw e;
    }
    await this.pruneEmptyDirs(this.parentOf(target));
  }

  /** Remove now-empty folders (e.g. d/ab) up to, never including, the vault folder. */
  private async pruneEmptyDirs(dir: string): Promise<void> {
    const root = this.path();
    while (dir.length > root.length && dir.startsWith(root + '/')) {
      try {
        await this.op((c) => c.rmdir(dir)); // fails unless empty
      } catch {
        return;
      }
      this.forgetDirs(dir);
      dir = this.parentOf(dir);
    }
  }

  private forgetDirs(dir: string): void {
    for (const d of this.dirs) if (d === dir || d.startsWith(dir + '/')) this.dirs.delete(d);
  }

  /** Write into `dir`, creating it; once more if a delete pruned it meanwhile. */
  private async inDir<T>(dir: string, fn: () => Promise<T>): Promise<T> {
    await this.mkdirs(dir);
    try {
      return await fn();
    } catch (e) {
      if (!isCode(e, 'ENOENT', 'ENOTDIR')) throw e;
      this.forgetDirs(dir);
      await this.mkdirs(dir);
      return fn();
    }
  }

  /** Stage the upload on the share itself; commit = rename. */
  async createUpload(id: string): Promise<UploadSink> {
    const dir = this.path('.nk-tmp');
    await this.mkdirs(dir);
    const file = `${dir}/${id}.part`;
    let handle: StorageHandle | null = await this.op((c) => c.openStorage(file, { write: true, create: true, truncate: true }));
    let size = 0;
    const self = this;
    const ensureHandle = async () => (handle ??= await self.op((c) => c.openStorage(file, { write: true })));
    return {
      async append(offset, body, maxBytes) {
        const h = await ensureHandle();
        if (offset < size) await h.truncate(offset);
        size = offset;
        try {
          size = await self.writeStream(h, offset, body, maxBytes);
        } catch (e) {
          await h.truncate(offset).catch(() => {});
          size = offset;
          throw e;
        }
        return size;
      },
      async commit(key) {
        assertValidKey(key);
        await handle?.close().catch(() => {});
        handle = null;
        const target = self.path(key);
        await self.inDir(self.parentOf(target), () => self.swapIn(file, target));
      },
      async abort() {
        await handle?.close().catch(() => {});
        handle = null;
        await self.op((c) => c.rm(file)).catch(() => {});
      },
    };
  }

  async close(): Promise<void> {
    const c = this.client;
    this.client = null;
    await c?.close().catch(() => c.abort());
  }
}
