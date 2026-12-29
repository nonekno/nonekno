import { randomBytes } from 'node:crypto';
import { createBackend, type Backend, type BackendConfig } from './backends/index.js';

/**
 * A mount is a live connection to a storage backend for one unlocked session.
 * The backend config (paths, later credentials) is stored encrypted in the
 * profile; the browser decrypts it after login and hands it to the server,
 * which keeps it only in memory. The mount id is an unguessable bearer token.
 * Mounts expire when the browser stops sending heartbeats (window closed).
 */
interface Mount {
  backend: Backend;
  lastSeen: number;
}

export class MountManager {
  private mounts = new Map<string, Mount>();
  private timer: NodeJS.Timeout;

  constructor(private readonly ttlMs = 90_000) {
    this.timer = setInterval(() => this.sweep(), 15_000);
    this.timer.unref();
  }

  async open(cfg: BackendConfig): Promise<string> {
    const backend = await createBackend(cfg);
    const id = randomBytes(24).toString('hex');
    this.mounts.set(id, { backend, lastSeen: Date.now() });
    return id;
  }

  get(id: string): Backend | undefined {
    const m = this.mounts.get(id);
    if (!m) return undefined;
    m.lastSeen = Date.now();
    return m.backend;
  }

  touch(ids: string[]): string[] {
    return ids.filter((id) => this.get(id) !== undefined);
  }

  async release(ids: string[]): Promise<void> {
    for (const id of ids) {
      const m = this.mounts.get(id);
      if (!m) continue;
      this.mounts.delete(id);
      await m.backend.close?.().catch(() => {});
    }
  }

  private sweep(): void {
    const now = Date.now();
    const stale = [...this.mounts.entries()].filter(([, m]) => now - m.lastSeen > this.ttlMs).map(([id]) => id);
    if (stale.length) void this.release(stale);
  }
}
