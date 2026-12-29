import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { createApp, parseIdleTimeout } from './app.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export interface StartOptions {
  host?: string;
  port?: number;
  dataDir?: string;
}

const LOOPBACK = ['127.0.0.1', 'localhost', '::1'];

export async function startServer(o: StartOptions = {}) {
  const host = o.host ?? process.env.HOST ?? '127.0.0.1';
  const port = o.port ?? Number(process.env.PORT ?? 8787);
  const dataDir = path.resolve(o.dataDir ?? process.env.NONEKNO_DATA_DIR ?? path.join(process.cwd(), 'data'));
  const webDir = process.env.NONEKNO_WEB_DIR ?? path.resolve(here, '../web');
  const allowedHosts = process.env.NONEKNO_ALLOWED_HOSTS
    ? process.env.NONEKNO_ALLOWED_HOSTS.split(',').map((s) => s.trim()).filter(Boolean)
    : LOOPBACK.includes(host)
      ? LOOPBACK
      : [];

  const app = await createApp({ dataDir, webDir, allowedHosts, basicAuth: process.env.NONEKNO_BASIC_AUTH,
    idleTimeoutMinutes: parseIdleTimeout(process.env.NONEKNO_IDLE_TIMEOUT),
  });
  const server = app.listen(port, host);
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  // Large uploads/streams: no request timeout.
  server.requestTimeout = 0;
  const addr = server.address() as AddressInfo;
  return { server, port: addr.port, host, dataDir };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startServer().then(({ host, port, dataDir }) => {
    console.log(`nonekno listening on http://${host === '0.0.0.0' ? 'localhost' : host}:${port}  (data: ${dataDir})`);
  });
}
