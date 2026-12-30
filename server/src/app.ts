import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { timingSafeEqual } from 'node:crypto';
import {
  BackendConfigError,
  NotFoundError,
  RangeNotSatisfiableError,
  allowedRoots,
  assertValidKey,
  type Backend,
  type ByteRange,
} from './backends/index.js';
import { MountManager } from './mounts.js';
import { ProfileError, ProfileStore } from './profiles.js';
import { UploadError, UploadManager } from './uploads.js';

export const DEFAULT_IDLE_MINUTES = 15;

/** NONEKNO_IDLE_TIMEOUT: minutes (decimals allowed), -1 = no limit; anything else invalid -> default. */
export function parseIdleTimeout(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_IDLE_MINUTES;
  const n = Number(raw.trim());
  if (n === -1) return -1;
  if (Number.isFinite(n) && n > 0) return n;
  console.warn(`nonekno: invalid NONEKNO_IDLE_TIMEOUT "${raw}", using ${DEFAULT_IDLE_MINUTES} minutes (-1 disables)`);
  return DEFAULT_IDLE_MINUTES;
}

export interface AppOptions {
  dataDir: string;
  webDir?: string;
  /** Hostnames accepted in the Host header (DNS-rebinding protection). Empty = any. */
  allowedHosts?: string[];
  /** Optional "user:password" HTTP basic auth for exposed deployments. */
  basicAuth?: string;
  /** Lock the vault after this many minutes without user activity; -1 = never. Default 15. */
  idleTimeoutMinutes?: number;
}

export async function createApp(opts: AppOptions) {
  const profiles = new ProfileStore(path.join(opts.dataDir, 'profiles'));
  await profiles.init();
  const mounts = new MountManager();
  const uploads = new UploadManager();

  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false);

  // --- security middleware -------------------------------------------------
  app.use((req, res, next) => {
    if (opts.allowedHosts?.length) {
      const host = (req.headers.host ?? '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
      if (!opts.allowedHosts.includes(host)) return res.status(403).send('Forbidden host');
    }
    // Same-origin only for state-changing requests.
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.headers.origin;
      if (origin && origin !== 'null') {
        try {
          if (new URL(origin).host !== req.headers.host) return res.status(403).send('Cross-origin request');
        } catch {
          return res.status(403).send('Bad origin');
        }
      }
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });

  if (opts.basicAuth) {
    const expected = Buffer.from('Basic ' + Buffer.from(opts.basicAuth).toString('base64'));
    app.use((req, res, next) => {
      const got = Buffer.from(req.headers.authorization ?? '');
      if (got.length === expected.length && timingSafeEqual(got, expected)) return next();
      res.setHeader('WWW-Authenticate', 'Basic realm="nonekno"');
      res.status(401).send('Authentication required');
    });
  }

  const api = express.Router();
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  const json = express.json({ limit: '1mb' });

  // Where the server runs, so the UI can suggest valid vault paths.
  api.get('/info', (_req, res) => {
    res.json({ platform: process.platform, localRoots: allowedRoots(), idleTimeoutMinutes: opts.idleTimeoutMinutes ?? DEFAULT_IDLE_MINUTES });
  });

  // --- profiles ---------------------------------------------------------------
  api.get('/profiles', async (_req, res) => {
    res.json(await profiles.list());
  });
  api.get('/profiles/:id', async (req, res) => {
    res.json(await profiles.get(req.params.id));
  });
  api.post('/profiles', json, async (req, res) => {
    res.status(201).json(await profiles.create(req.body));
  });
  api.put('/profiles/:id', json, async (req, res) => {
    res.json(await profiles.update(req.params.id, req.headers['x-profile-auth'], req.body));
  });
  api.delete('/profiles/:id', async (req, res) => {
    await profiles.delete(req.params.id, req.headers['x-profile-auth']);
    res.status(204).end();
  });

  // --- mounts (backend sessions) ---------------------------------------------
  api.post('/mounts', json, async (req, res) => {
    res.status(201).json({ mountId: await mounts.open(req.body?.backend) });
  });
  api.post('/mounts/heartbeat', json, (req, res) => {
    res.json({ alive: mounts.touch(arr(req.body?.ids)) });
  });
  // Also accepts text/plain bodies, as sent by navigator.sendBeacon on unload.
  api.post('/mounts/release', express.text({ type: '*/*', limit: '64kb' }), async (req, res) => {
    let ids: string[] = [];
    try {
      ids = arr(typeof req.body === 'string' ? JSON.parse(req.body).ids : req.body?.ids);
    } catch {
      /* ignore */
    }
    await mounts.release(ids);
    res.status(204).end();
  });

  // --- objects ------------------------------------------------------------------
  const m = express.Router({ mergeParams: true });
  const backendOf = (req: Request): Backend => {
    const b = mounts.get((req.params as Record<string, string>).mount);
    if (!b) throw new HttpError(410, 'Session expired — please sign in again', 'sessionExpired');
    return b;
  };
  const keyOf = (req: Request): string => {
    const k = req.query.key;
    if (typeof k !== 'string') throw new HttpError(400, 'Missing key');
    assertValidKey(k);
    return k;
  };

  m.get('/obj', async (req, res) => {
    const backend = backendOf(req);
    const key = keyOf(req);
    const range = parseRange(req.headers.range);
    const r = await backend.get(key, range ?? undefined);
    res.status(range ? 206 : 200);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', String(r.end - r.start + 1));
    if (range) res.setHeader('Content-Range', `bytes ${r.start}-${r.end}/${r.size}`);
    try {
      await pipeline(r.stream, res);
    } catch {
      /* client went away (e.g. video seek) */
    }
  });
  m.get('/stat', async (req, res) => {
    const st = await backendOf(req).stat(keyOf(req));
    if (!st) return res.status(404).json({ error: 'Not found' });
    res.json(st);
  });
  m.put('/obj', async (req, res) => {
    const len = Number(req.headers['content-length']);
    if (!Number.isFinite(len) || len > 64 * 1024 * 1024) throw new HttpError(413, 'Use the upload API for large objects');
    await backendOf(req).put(keyOf(req), req);
    res.status(204).end();
  });
  m.delete('/obj', async (req, res) => {
    await backendOf(req).delete(keyOf(req));
    res.status(204).end();
  });

  m.post('/uploads', async (req, res) => {
    // ?key=: the object's key, known up front (lets S3 upload straight to it); optional.
    const key = typeof req.query.key === 'string' ? req.query.key : undefined;
    res.status(201).json({ uploadId: await uploads.begin((req.params as Record<string, string>).mount, backendOf(req), key) });
  });
  m.put('/uploads/:id', async (req, res) => {
    backendOf(req);
    const offset = Number(req.query.offset);
    const size = await uploads.part((req.params as Record<string, string>).mount, (req.params as Record<string, string>).id, offset, req);
    res.json({ size });
  });
  m.post('/uploads/:id/complete', json, async (req, res) => {
    backendOf(req);
    await uploads.complete((req.params as Record<string, string>).mount, (req.params as Record<string, string>).id, keyOf(req), Number(req.body?.size));
    res.status(204).end();
  });
  m.delete('/uploads/:id', async (req, res) => {
    await uploads.abort((req.params as Record<string, string>).mount, (req.params as Record<string, string>).id);
    res.status(204).end();
  });

  api.use('/m/:mount', m);
  api.use((_req, res) => res.status(404).json({ error: 'Not found' }));
  app.use('/api', api);

  // Decrypted streams are produced by the service worker; reaching the server means it is not active.
  app.use('/__nk', (_req, res) => res.status(410).send('Reload the page and sign in again.'));

  // --- static web app --------------------------------------------------------------
  if (opts.webDir && fs.existsSync(opts.webDir)) {
    app.use(
      express.static(opts.webDir, {
        index: 'index.html',
        setHeaders: (res, file) => {
          if (file.endsWith('sw.js') || file.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
          if (file.endsWith('.html')) res.setHeader('Content-Security-Policy', CSP);
        },
      }),
    );
    app.get('/{*splat}', (_req, res) => {
      res.setHeader('Content-Security-Policy', CSP);
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(opts.webDir!, 'index.html'));
    });
  }

  // --- errors -------------------------------------------------------------------------
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status =
      err instanceof HttpError || err instanceof ProfileError || err instanceof UploadError
        ? err.status
        : err instanceof NotFoundError
          ? 404
          : err instanceof RangeNotSatisfiableError
            ? 416
            : err instanceof BackendConfigError
              ? 400
              : typeof err?.status === 'number'
                ? err.status
                : 500;
    if (status === 416 && err instanceof RangeNotSatisfiableError) res.setHeader('Content-Range', `bytes */${err.size}`);
    if (status >= 500) console.error(err);
    if (res.headersSent) return res.destroy();
    if (status >= 500) return res.status(status).json({ error: 'Server error', code: 'server' });
    res.status(status).json({ error: String(err?.message ?? err), code: err?.code, params: err?.params });
  });

  return app;
}

/** App pages: own scripts only (+ WebAssembly for Argon2), no external connections. */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "frame-src 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

class HttpError extends Error {
  constructor(
    public status: number,
    msg: string,
    public code?: string,
  ) {
    super(msg);
  }
}

function arr(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 64) : [];
}

/** Single "bytes=a-b" / "bytes=a-" range. Suffix ranges are not used by our client. */
function parseRange(h: string | undefined): ByteRange | null {
  if (!h) return null;
  const mm = /^bytes=(\d+)-(\d*)$/.exec(h.trim());
  if (!mm) throw new HttpError(416, 'Unsupported range');
  const start = Number(mm[1]);
  const end = mm[2] ? Number(mm[2]) : undefined;
  return { start, end };
}
