import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { type Backend, assertValidKey } from './backends/index.js';

/**
 * Large (multi-GB) uploads arrive as a sequence of ciphertext parts, each
 * tagged with its byte offset, so a failed part can simply be re-sent.
 * Parts are appended to a staging file which is committed to the backend at
 * the end — by rename when the backend is a local folder, otherwise by
 * streaming it to the backend.
 */
interface Upload {
  id: string;
  mountId: string;
  file: string;
  size: number;
  backend: Backend;
  lastSeen: number;
  busy: boolean;
}

export class UploadError extends Error {
  constructor(public status: number, msg: string) {
    super(msg);
  }
}

const MAX_PART = 64 * 1024 * 1024;

export class UploadManager {
  private uploads = new Map<string, Upload>();
  private timer: NodeJS.Timeout;

  constructor(private readonly ttlMs = 30 * 60_000) {
    this.timer = setInterval(() => this.sweep(), 60_000);
    this.timer.unref();
  }

  async begin(mountId: string, backend: Backend): Promise<string> {
    const dir = backend.stagingDir?.() ?? path.join(os.tmpdir(), 'nonekno-uploads');
    await fs.mkdir(dir, { recursive: true });
    const id = randomBytes(16).toString('hex');
    const file = path.join(dir, `${id}.part`);
    await fs.writeFile(file, Buffer.alloc(0));
    this.uploads.set(id, { id, mountId, file, size: 0, backend, lastSeen: Date.now(), busy: false });
    return id;
  }

  private take(mountId: string, id: string): Upload {
    const u = this.uploads.get(id);
    if (!u || u.mountId !== mountId) throw new UploadError(404, 'Upload not found');
    if (u.busy) throw new UploadError(409, 'Upload busy');
    u.lastSeen = Date.now();
    return u;
  }

  /** Append a part at `offset`. Re-sending an earlier part rewinds to it. */
  async part(mountId: string, id: string, offset: number, body: Readable): Promise<number> {
    const u = this.take(mountId, id);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > u.size) {
      throw new UploadError(409, `Bad offset; expected ${u.size}`);
    }
    u.busy = true;
    try {
      if (offset < u.size) {
        await fs.truncate(u.file, offset);
        u.size = offset;
      }
      let received = 0;
      body.on('data', (c: Buffer) => {
        received += c.length;
        if (received > MAX_PART) body.destroy(new UploadError(413, 'Part too large'));
      });
      try {
        await pipeline(body, createWriteStream(u.file, { flags: 'r+', start: offset }));
      } catch (e) {
        await fs.truncate(u.file, offset).catch(() => {});
        throw e;
      }
      u.size = offset + received;
      return u.size;
    } finally {
      u.busy = false;
      u.lastSeen = Date.now();
    }
  }

  async complete(mountId: string, id: string, key: string, expectedSize: number): Promise<void> {
    assertValidKey(key);
    const u = this.take(mountId, id);
    if (expectedSize !== u.size) throw new UploadError(409, `Size mismatch: have ${u.size}`);
    u.busy = true;
    try {
      if (u.backend.commitStaged && u.backend.stagingDir) {
        await u.backend.commitStaged(u.file, key);
      } else {
        await u.backend.put(key, createReadStream(u.file));
        await fs.rm(u.file, { force: true });
      }
      this.uploads.delete(id);
    } finally {
      u.busy = false;
    }
  }

  async abort(mountId: string, id: string): Promise<void> {
    const u = this.uploads.get(id);
    if (!u || u.mountId !== mountId) return;
    this.uploads.delete(id);
    await fs.rm(u.file, { force: true });
  }

  private sweep(): void {
    const now = Date.now();
    for (const u of this.uploads.values()) {
      if (!u.busy && now - u.lastSeen > this.ttlMs) void this.abort(u.mountId, u.id);
    }
  }
}
