import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { UploadSink } from './types.js';

export class PartTooLargeError extends Error {
  status = 413;
  constructor() {
    super('Part too large');
  }
}

/** Counts bytes passing through and fails once `max` is exceeded. */
export function byteLimit(max: number, onBytes: (n: number) => void): Transform {
  let n = 0;
  return new Transform({
    transform(chunk: Buffer, _enc, cb) {
      n += chunk.length;
      if (n > max) return cb(new PartTooLargeError());
      onBytes(chunk.length);
      cb(null, chunk);
    },
  });
}

/** Upload staged in a local file; `onCommit` moves or copies it into place. */
export class FileSink implements UploadSink {
  private size = 0;

  private constructor(
    private readonly file: string,
    private readonly onCommit: (file: string, key: string) => Promise<void>,
  ) {}

  static async create(dir: string, id: string, onCommit: (file: string, key: string) => Promise<void>): Promise<FileSink> {
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, `${id}.part`);
    await fs.writeFile(file, Buffer.alloc(0));
    return new FileSink(file, onCommit);
  }

  async append(offset: number, body: Readable, maxBytes: number): Promise<number> {
    if (offset < this.size) await fs.truncate(this.file, offset);
    this.size = offset;
    let written = 0;
    try {
      await pipeline(body, byteLimit(maxBytes, (n) => (written += n)), createWriteStream(this.file, { flags: 'r+', start: offset }));
    } catch (e) {
      await fs.truncate(this.file, offset).catch(() => {});
      throw e;
    }
    this.size = offset + written;
    return this.size;
  }

  async commit(key: string): Promise<void> {
    await this.onCommit(this.file, key);
    await fs.rm(this.file, { force: true });
  }

  async abort(): Promise<void> {
    await fs.rm(this.file, { force: true });
  }
}
