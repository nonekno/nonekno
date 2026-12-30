import { createReadStream } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { Readable } from 'node:stream';
import { type Backend, type UploadSink, assertValidKey } from './backends/index.js';
import { FileSink } from './backends/filesink.js';

/**
 * Large (multi-GB) uploads arrive as a sequence of ciphertext parts, each
 * tagged with its byte offset, so a failed part can simply be re-sent.
 * Parts go to an UploadSink provided by the backend (staged inside the
 * storage and committed by rename), or to a local temp file that is
 * streamed to the backend at the end.
 */
interface Upload {
  id: string;
  mountId: string;
  sink: UploadSink;
  size: number;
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

  async begin(mountId: string, backend: Backend, key?: string): Promise<string> {
    if (key !== undefined) assertValidKey(key);
    const id = randomBytes(16).toString('hex');
    const sink = backend.createUpload
      ? await backend.createUpload(id, key)
      : await FileSink.create(path.join(os.tmpdir(), 'nonekno-uploads'), id, (file, key) => backend.put(key, createReadStream(file)));
    this.uploads.set(id, { id, mountId, sink, size: 0, lastSeen: Date.now(), busy: false });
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
      u.size = offset; // anything after offset is dropped, also when the part fails
      u.size = await u.sink.append(offset, body, MAX_PART);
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
      await u.sink.commit(key);
      this.uploads.delete(id);
    } finally {
      u.busy = false;
    }
  }

  async abort(mountId: string, id: string): Promise<void> {
    const u = this.uploads.get(id);
    if (!u || u.mountId !== mountId) return;
    this.uploads.delete(id);
    await u.sink.abort().catch(() => {});
  }

  private sweep(): void {
    const now = Date.now();
    for (const u of this.uploads.values()) {
      if (!u.busy && now - u.lastSeen > this.ttlMs) void this.abort(u.mountId, u.id);
    }
  }
}
