import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  type Backend,
  type ByteRange,
  type GetResult,
  BackendConfigError,
  NotFoundError,
  assertValidKey,
  resolveRange,
} from './types.js';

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
    const where = roots.length ? ` Dostępne lokalizacje: ${roots.join(', ')}` : '';
    if (typeof cfg.path !== 'string') throw new BackendConfigError('Brak ścieżki folderu');
    if (process.platform !== 'win32' && /^[A-Za-z]:[\\/]/.test(cfg.path)) {
      throw new BackendConfigError(
        `Serwer działa na Linuxie (np. w kontenerze Docker) i nie widzi dysków Windows takich jak ${cfg.path.slice(0, 2)}. ` +
          `Zamontuj ten folder jako wolumen kontenera i podaj ścieżkę wewnątrz kontenera.${where}`,
      );
    }
    if (!path.isAbsolute(cfg.path)) {
      throw new BackendConfigError(`Ścieżka folderu musi być bezwzględna.${where}`);
    }
    this.root = path.resolve(cfg.path);
    if (roots.length && !roots.some((r) => isInside(this.root, r))) {
      throw new BackendConfigError(`Folder poza dozwolonymi lokalizacjami.${where}`);
    }
  }

  /** Ensure the vault folder exists (creating it if its parent exists). */
  async init(): Promise<void> {
    try {
      const st = await fs.stat(this.root);
      if (!st.isDirectory()) throw new BackendConfigError('Wskazana ścieżka nie jest folderem');
    } catch (e: any) {
      if (e?.code !== 'ENOENT') throw e;
      try {
        await fs.mkdir(this.root);
      } catch (e2: any) {
        throw new BackendConfigError(`Nie można utworzyć folderu: ${e2?.code ?? e2}`);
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
    await fs.mkdir(path.dirname(full), { recursive: true });
    const tmp = `${full}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      await pipeline(body, createWriteStream(tmp));
      await fs.rename(tmp, full);
    } catch (e) {
      await fs.rm(tmp, { force: true });
      throw e;
    }
  }

  stagingDir(): string {
    return path.join(this.root, '.nk-tmp');
  }

  async commitStaged(stagedFile: string, key: string): Promise<void> {
    const full = this.file(key);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.rename(stagedFile, full);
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
    await fs.rm(this.file(key), { force: true });
  }
}
