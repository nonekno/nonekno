/*
 * nonekno service worker: on-the-fly decryption for streaming.
 *
 * The page registers an opened file under a random token (/__nk/stream/<token>/<name>)
 * together with its file key. Requests for that URL — from <video>, <audio>, <img>,
 * downloads — are answered here: the needed ciphertext chunks are fetched from the
 * server with a Range request, decrypted with WebCrypto and streamed back, with full
 * HTTP Range support so media can seek. Plaintext never touches the network or disk.
 *
 * Keys live only in this worker's memory. If the worker was restarted and lost them,
 * it asks the open page again; once all pages are closed, nothing remains.
 */
const HEADER_LEN = 68;
const TAG_LEN = 16;
const BATCH_CHUNKS = 64; // ciphertext chunks per upstream range request

/** token -> { mountId, key, size, chunkSize, fileKey (CryptoKey|string b64), mime, name } */
const entries = new Map();

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('message', (e) => {
  const m = e.data || {};
  if (m.type === 'nk-register') entries.set(m.token, { ...m.info });
  else if (m.type === 'nk-unregister') entries.delete(m.token);
  else if (m.type === 'nk-clear') entries.clear();
  // A page loaded past the worker (hard reload, Ctrl+F5) asks to be taken over.
  else if (m.type === 'nk-claim') e.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith('/__nk/stream/')) return;
  e.respondWith(handle(e, url));
});

function b64(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function askClients(token, preferredId) {
  const all = await self.clients.matchAll({ type: 'window' });
  all.sort((a, b) => (a.id === preferredId ? -1 : b.id === preferredId ? 1 : 0));
  for (const c of all) {
    const info = await new Promise((resolve) => {
      const ch = new MessageChannel();
      const t = setTimeout(() => resolve(null), 1500);
      ch.port1.onmessage = (ev) => {
        clearTimeout(t);
        resolve(ev.data);
      };
      c.postMessage({ type: 'nk-need-key', token }, [ch.port2]);
    });
    if (info) return info;
  }
  return null;
}

async function entryFor(token, clientId) {
  let ent = entries.get(token);
  if (!ent) {
    const info = await askClients(token, clientId);
    if (!info) return null;
    ent = { ...info };
    entries.set(token, ent);
  }
  if (typeof ent.fileKey === 'string') {
    ent.fileKey = await crypto.subtle.importKey('raw', b64(ent.fileKey), 'AES-GCM', false, ['decrypt']);
  }
  return ent;
}

function nonce(i, last) {
  const n = new Uint8Array(12);
  new DataView(n.buffer).setUint32(7, i >>> 0);
  n[11] = last ? 1 : 0;
  return n;
}

function parseRange(h, size) {
  if (!h) return null;
  const m = /^bytes=(\d*)-(\d*)/.exec(h.trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start, end;
  if (m[1] === '') {
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start > end || start >= size) return { invalid: true };
  return { start, end };
}

async function handle(event, url) {
  const token = url.pathname.split('/')[3];
  const ent = await entryFor(token, event.clientId || event.resultingClientId);
  if (!ent) return new Response('Plik niedostępny — sejf zablokowany', { status: 410 });

  const size = ent.size;
  const range = parseRange(event.request.headers.get('Range'), size);
  if (range && range.invalid) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  }
  const start = range ? range.start : 0;
  const end = range ? range.end : size - 1;

  const headers = new Headers({
    'Content-Type': ent.mime || 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Content-Length': String(Math.max(0, end - start + 1)),
    'Cache-Control': 'no-store',
  });
  if (range) headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  // Decrypted content must never run as same-origin script (e.g. an .html or .svg
  // opened directly). PDF is exempt because the built-in viewer refuses sandboxing.
  if (ent.mime !== 'application/pdf') headers.set('Content-Security-Policy', 'sandbox');
  headers.set('X-Content-Type-Options', 'nosniff');
  if (url.searchParams.get('dl') === '1') {
    headers.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(ent.name)}`);
  }
  if (size === 0 || end < start) return new Response(new Uint8Array(0), { status: range ? 206 : 200, headers });

  const cs = ent.chunkSize;
  const cct = cs + TAG_LEN;
  const nChunks = Math.max(1, Math.ceil(size / cs));
  const firstChunk = Math.floor(start / cs);
  const lastChunk = Math.floor(end / cs);
  const ctTotal = HEADER_LEN + size + nChunks * TAG_LEN;
  const abort = new AbortController();

  let chunk = firstChunk;
  let reader = null;
  let buf = new Uint8Array(0);

  async function openBatch() {
    const batchEnd = Math.min(lastChunk, chunk + BATCH_CHUNKS - 1);
    const a = HEADER_LEN + chunk * cct;
    const b = Math.min(HEADER_LEN + (batchEnd + 1) * cct, ctTotal) - 1;
    const r = await fetch(`/api/m/${ent.mountId}/obj?key=${encodeURIComponent(ent.key)}`, {
      headers: { Range: `bytes=${a}-${b}` },
      signal: abort.signal,
    });
    if (!r.ok) throw new Error(`upstream ${r.status}`);
    reader = r.body.getReader();
    buf = new Uint8Array(0);
  }

  const body = new ReadableStream({
    async pull(controller) {
      try {
        if (chunk > lastChunk) {
          controller.close();
          return;
        }
        if (!reader) await openBatch();
        const last = chunk === nChunks - 1;
        const need = last ? HEADER_LEN + size + nChunks * TAG_LEN - (HEADER_LEN + chunk * cct) : cct;
        while (buf.length < need) {
          const { value, done } = await reader.read();
          if (done) {
            if (buf.length < need) {
              // batch ended exactly on a chunk boundary: open the next one
              if (buf.length === 0) {
                await openBatch();
                continue;
              }
              throw new Error('Truncated ciphertext');
            }
            break;
          }
          const nb = new Uint8Array(buf.length + value.length);
          nb.set(buf);
          nb.set(value, buf.length);
          buf = nb;
        }
        const ct = buf.subarray(0, need);
        buf = buf.slice(need);
        const pt = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce(chunk, last) }, ent.fileKey, ct));
        const chunkStart = chunk * cs;
        const s = Math.max(0, start - chunkStart);
        const e = Math.min(pt.length, end - chunkStart + 1);
        chunk++;
        if (buf.length === 0 && chunk <= lastChunk && (chunk - firstChunk) % BATCH_CHUNKS === 0) {
          reader.cancel().catch(() => {});
          reader = null;
        }
        controller.enqueue(pt.subarray(s, e));
      } catch (err) {
        abort.abort();
        controller.error(err);
      }
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(body, { status: range ? 206 : 200, headers });
}
