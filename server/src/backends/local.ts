import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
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
import { FileSink } from './filesink.js';

export interface LocalBackendConfig {
  type: 'local';
  /** Absolute path of the vault folder (local disk or mounted NAS share). */
  path: string;
}

/** Folders the local backend may use. Empty = unrestricted (desktop mode). */
export function allowedRoots(): string[] {
  const raw = process.env.NONEKNO_LOCAL_ROOTS ?? '';
  return raw
    .split(path.delimiter)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => path.resolve(s));
}

function isInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export class LocalBackend implements Backend {
  private readonly root: string;

  constructor(cfg: LocalBackendConfig) {
    const roots = allowedRoots();
    const where = roots.length ? ` Available locations: ${roots.join(', ')}` : '';
    if (typeof cfg.path !== 'string') throw new BackendConfigError('Missing folder path', 'pathNotAbsolute', { roots });
    if (process.platform !== 'win32' && /^[A-Za-z]:[\\/]/.test(cfg.path)) {
      throw new BackendConfigError(
        `The server runs on Linux (e.g. in a Docker container) and cannot see Windows drives such as ${cfg.path.slice(0, 2)}. ` +
          `Mount the folder as a container volume and enter the path inside the container.${where}`,
        'windowsPathOnLinux',
        { drive: cfg.path.slice(0, 2), roots },
      );
    }
    if (!path.isAbsolute(cfg.path)) {
      throw new BackendConfigError(`The folder path must be absolute.${where}`, 'pathNotAbsolute', { roots });
    }
    this.root = path.resolve(cfg.path);
    if (roots.length && !roots.some((r) => isInside(this.root, r))) {
      throw new BackendConfigError(`The folder is outside the allowed locations.${where}`, 'pathNotAllowed', { roots });
    }
  }

  /** Ensure the vault folder exists (creating it if its parent exists). */
  async init(): Promise<void> {
    try {
      const st = await fs.stat(this.root);
      if (!st.isDirectory()) throw new BackendConfigError('The path is not a folder', 'notDirectory');
    } catch (e: any) {
      if (e?.code !== 'ENOENT') throw e;
      try {
        await fs.mkdir(this.root);
      } catch (e2: any) {
        throw new BackendConfigError(`Cannot create the folder: ${e2?.code ?? e2}`, 'cannotCreate', { reason: String(e2?.code ?? e2) });
      }
    }
  }

  private file(key: string): string {
    assertValidKey(key);
    const full = path.resolve(this.root, ...key.split('/'));
    if (!isInside(full, this.root) || full === this.root) throw new BackendConfigError('Invalid object key');
    return full;
  }

  async get(key: string, range?: ByteRange): Promise<GetResult> {
    const full = this.file(key);
    let size: number;
    try {
      size = (await fs.stat(full)).size;
    } catch (e: any) {
      if (e?.code === 'ENOENT') throw new NotFoundError(key);
      throw e;
    }
    const { start, end } = resolveRange(size, range);
    const stream = end < start ? Readable.from([]) : createReadStream(full, { start, end });
    return { stream, size, start, end };
  }

  async put(key: string, body: Readable): Promise<void> {
    const full = this.file(key);
    const tmp = `${full}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      // Open first (retryable), then stream: a failed pipeline would have consumed the body.
      const fh = await this.inDir(full, () => fs.open(tmp, 'w'));
      await pipeline(body, fh.createWriteStream());
      await this.inDir(full, () => fs.rename(tmp, full));
    } catch (e) {
      await fs.rm(tmp, { force: true });
      throw e;
    }
  }

  /** Stage uploads inside the vault folder so committing is a rename, not a copy. */
  createUpload(id: string): Promise<UploadSink> {
    return FileSink.create(path.join(this.root, '.nk-tmp'), id, async (staged, key) => {
      const full = this.file(key);
      await this.inDir(full, () => fs.rename(staged, full));
    });
  }

  async stat(key: string): Promise<{ size: number } | null> {
    try {
      return { size: (await fs.stat(this.file(key))).size };
    } catch (e: any) {
      if (e?.code === 'ENOENT') return null;
      throw e;
    }
  }

  async delete(key: string): Promise<void> {
    const full = this.file(key);
    await fs.rm(full, { force: true });
    await this.pruneEmptyDirs(path.dirname(full));
  }

  /** Remove now-empty folders (e.g. d/ab) up to, never including, the vault folder. */
  private async pruneEmptyDirs(dir: string): Promise<void> {
    while (dir !== this.root && isInside(dir, this.root)) {
      try {
        await fs.rmdir(dir); // fails unless empty
      } catch {
        return;
      }
      dir = path.dirname(dir);
    }
  }

  /** Run a write into the folder of `full`, creating it; once more if a delete pruned it meanwhile. */
  private async inDir<T>(full: string, fn: () => Promise<T>): Promise<T> {
    await fs.mkdir(path.dirname(full), { recursive: true });
    try {
      return await fn();
    } catch (e: any) {
      if (e?.code !== 'ENOENT') throw e;
      await fs.mkdir(path.dirname(full), { recursive: true });
      return fn();
    }
  }
}
