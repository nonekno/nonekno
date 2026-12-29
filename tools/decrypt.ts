/**
 * Decrypt a whole nonekno vault into a plain folder tree, offline.
 *
 *   npm run decrypt -- <vault folder> <output folder>
 *
 * The password is asked for (hidden) or read from NONEKNO_PASSWORD. Uses the same
 * crypto module as the app (web/src/lib/crypto.ts); see docs/FORMAT.md.
 * Files already in the output with the right size are skipped, so an interrupted
 * run can simply be started again.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  HEADER_LEN,
  TAG_LEN,
  type KdfParams,
  type Sealed,
  decodeUtf8,
  decryptBuffer,
  decryptChunk,
  deriveRoot,
  hkdf,
  importAesKey,
  parseHeader,
  plainSizeFromCipher,
  unseal,
} from '../web/src/lib/crypto.ts';

interface VaultHeader {
  format: string;
  version: number;
  id: string;
  kdf: KdfParams;
  masterKey: Sealed;
}

interface Entry {
  id: string;
  type: 'file' | 'folder';
  name: string;
  parent: string | null;
  mtime: number;
  size?: number;
  tags?: string[];
}

export class DecryptError extends Error {}

export interface Progress {
  event: 'file' | 'skip' | 'error' | 'folder';
  path: string;
  size?: number;
  error?: string;
}

export interface Summary {
  folders: number;
  files: number;
  skipped: number;
  failed: number;
  bytes: number;
}

const dataPath = (vault: string, id: string) => path.join(vault, 'd', id.slice(0, 2), id);

/** Unlock the vault's master key with the password. */
export async function unlockMaster(vault: string, password: string): Promise<CryptoKey> {
  let h: VaultHeader;
  try {
    h = JSON.parse(await fsp.readFile(path.join(vault, 'nonekno.vault'), 'utf8'));
  } catch (e: any) {
    throw new DecryptError(e?.code === 'ENOENT' ? `No vault here (nonekno.vault not found in ${vault})` : `Cannot read nonekno.vault: ${e?.message ?? e}`);
  }
  if (h.format !== 'nonekno-vault' || h.version !== 1) throw new DecryptError('Unsupported vault format');
  const kek = await importAesKey(await hkdf(await deriveRoot(password, h.kdf), 'nonekno/vault/kek'));
  try {
    return await importAesKey(await unseal(kek, h.masterKey, `nonekno/vault/${h.id}`));
  } catch {
    throw new DecryptError('Wrong password');
  }
}

/** The decrypted index; falls back to the backup copy if the main one is damaged. */
export async function readIndex(vault: string, master: CryptoKey): Promise<Record<string, Entry>> {
  let lastErr: unknown;
  for (const name of ['index.nkv', 'index.bak.nkv']) {
    try {
      const ct = new Uint8Array(await fsp.readFile(path.join(vault, name)));
      const doc = JSON.parse(decodeUtf8(await decryptBuffer(master, ct)));
      if (doc?.format !== 'nonekno-index') throw new Error('not an index');
      if (name !== 'index.nkv') console.warn('warning: the main index is damaged, using the backup (index.bak.nkv)');
      return doc.entries;
    } catch (e) {
      lastErr = e;
    }
  }
  throw new DecryptError(`Cannot read the vault index: ${(lastErr as any)?.message ?? lastErr}`);
}

const WIN_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** A name that is valid on Windows, macOS and Linux. */
export function safeName(name: string): string {
  let n = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '');
  if (!n || n === '.' || n === '..') n = '_';
  if (WIN_RESERVED.test(n)) n = '_' + n;
  return n;
}

/** Relative output path for every entry; siblings whose names collide (incl. case) get " (2)", " (3)"… */
export function planPaths(entries: Record<string, Entry>): Map<string, string> {
  const children = new Map<string | null, Entry[]>();
  for (const e of Object.values(entries)) {
    const parent = e.parent && entries[e.parent] ? e.parent : null; // orphans go to the root
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent)!.push(e);
  }
  const out = new Map<string, string>();
  const rootNames = new Set<string>();
  const walk = (parent: string | null, dir: string, seen: Set<string>, extra: Entry[] = []) => {
    const used = parent === null ? rootNames : new Set<string>();
    const list = extra.length ? extra : (children.get(parent) ?? []).sort((a, b) => a.mtime - b.mtime || a.id.localeCompare(b.id));
    for (const e of list) {
      if (seen.has(e.id) || out.has(e.id)) continue;
      const base = safeName(e.name);
      const dot = e.type === 'file' ? base.lastIndexOf('.') : -1;
      const stem = dot > 0 ? base.slice(0, dot) : base;
      const ext = dot > 0 ? base.slice(dot) : '';
      let name = base;
      for (let i = 2; used.has(name.toLowerCase()); i++) name = `${stem} (${i})${ext}`;
      used.add(name.toLowerCase());
      const rel = dir ? path.join(dir, name) : name;
      out.set(e.id, rel);
      if (e.type === 'folder') walk(e.id, rel, new Set([...seen, e.id]));
    }
  };
  walk(null, '', new Set());
  // Entries unreachable from the root (a corrupt parent cycle) are put at the top level.
  for (const e of Object.values(entries)) if (!out.has(e.id)) walk(null, '', new Set(), [e]);
  return out;
}

/** Stream-decrypt one data object to `dest` (via a temp file). Returns the plaintext size. */
async function decryptFile(master: CryptoKey, src: string, dest: string): Promise<number> {
  const fh = await fsp.open(src, 'r');
  const tmp = dest + '.nk-partial';
  const out = fs.createWriteStream(tmp);
  const write = (b: Uint8Array) =>
    new Promise<void>((res, rej) => {
      if (out.write(b)) res();
      else {
        out.once('drain', res);
        out.once('error', rej);
      }
    });
  try {
    const { size: ctSize } = await fh.stat();
    const header = new Uint8Array(HEADER_LEN);
    if ((await fh.read(header, 0, HEADER_LEN, 0)).bytesRead !== HEADER_LEN) throw new Error('truncated data object');
    const { fk, chunkSize } = await parseHeader(master, header);
    const plain = plainSizeFromCipher(ctSize, chunkSize);
    const step = chunkSize + TAG_LEN;
    const n = Math.ceil((ctSize - HEADER_LEN) / step);
    const buf = new Uint8Array(step);
    for (let i = 0; i < n; i++) {
      const at = HEADER_LEN + i * step;
      const len = Math.min(step, ctSize - at);
      const { bytesRead } = await fh.read(buf, 0, len, at);
      if (bytesRead !== len) throw new Error('short read');
      await write(await decryptChunk(fk, i, i === n - 1, buf.slice(0, len)));
    }
    await new Promise<void>((res, rej) => out.end((e?: Error | null) => (e ? rej(e) : res())));
    await fsp.rename(tmp, dest);
    return plain;
  } catch (e) {
    out.destroy();
    await fsp.rm(tmp, { force: true });
    throw e;
  } finally {
    await fh.close();
  }
}

export async function decryptVault(opts: { vault: string; out: string; password: string; onProgress?: (p: Progress) => void }): Promise<Summary> {
  const vault = path.resolve(opts.vault);
  const outRoot = path.resolve(opts.out);
  if (outRoot === vault || outRoot.startsWith(vault + path.sep)) throw new DecryptError('The output folder must be outside the vault');
  const master = await unlockMaster(vault, opts.password);
  const entries = await readIndex(vault, master);
  const paths = planPaths(entries);
  const sum: Summary = { folders: 0, files: 0, skipped: 0, failed: 0, bytes: 0 };
  await fsp.mkdir(outRoot, { recursive: true });

  const ordered = [...paths.entries()].sort((a, b) => a[1].length - b[1].length); // parents first
  for (const [id, rel] of ordered) {
    const e = entries[id];
    const dest = path.join(outRoot, rel);
    const time = new Date(e.mtime || Date.now());
    try {
      if (e.type === 'folder') {
        await fsp.mkdir(dest, { recursive: true });
        sum.folders++;
        opts.onProgress?.({ event: 'folder', path: rel });
        continue;
      }
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      const existing = await fsp.stat(dest).catch(() => null);
      if (existing?.isFile() && existing.size === e.size) {
        sum.skipped++;
        opts.onProgress?.({ event: 'skip', path: rel, size: e.size });
        continue;
      }
      const size = await decryptFile(master, dataPath(vault, id), dest);
      if (e.size !== undefined && size !== e.size) throw new Error(`size ${size}, index says ${e.size}`);
      await fsp.utimes(dest, time, time);
      sum.files++;
      sum.bytes += size;
      opts.onProgress?.({ event: 'file', path: rel, size });
    } catch (err: any) {
      sum.failed++;
      opts.onProgress?.({ event: 'error', path: rel, error: err?.code === 'ENOENT' ? 'data object missing' : String(err?.message ?? err) });
    }
  }
  // Folder times last: writing files into them changed the times.
  for (const [id, rel] of ordered.reverse()) {
    const e = entries[id];
    if (e.type === 'folder' && e.mtime) await fsp.utimes(path.join(outRoot, rel), new Date(e.mtime), new Date(e.mtime)).catch(() => {});
  }
  return sum;
}

// --- command line -----------------------------------------------------------

/** Hidden password prompt on a terminal; a plain line read otherwise (e.g. piped). */
function askPassword(prompt: string): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    process.stderr.write(prompt);
    return new Promise((resolve) => {
      const rl = readline.createInterface({ input: stdin, terminal: false });
      rl.once('line', (l) => {
        rl.close();
        resolve(l);
      });
      rl.once('close', () => resolve(''));
    });
  }
  return new Promise((resolve) => {
    process.stderr.write(prompt);
    let pw = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (s: string) => {
      for (const ch of s) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          process.stderr.write('\n');
          return resolve(pw);
        }
        if (ch === '\u0003') {
          process.stderr.write('\n');
          process.exit(130);
        }
        if (ch === '\u007f' || ch === '\b') pw = pw.slice(0, -1);
        else if (ch >= ' ') pw += ch;
      }
    };
    stdin.on('data', onData);
  });
}

function fmtBytes(n: number): string {
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
}

async function cli() {
  const [vault, out] = process.argv.slice(2);
  if (!vault || !out || process.argv.includes('--help') || process.argv.includes('-h')) {
    console.error('Usage: npm run decrypt -- <vault folder> <output folder>');
    console.error('Decrypts every file of a nonekno vault into a plain folder tree.');
    console.error('The password is asked for, or taken from the NONEKNO_PASSWORD environment variable.');
    process.exit(2);
  }
  const password = process.env.NONEKNO_PASSWORD ?? (await askPassword('Vault password: '));
  if (!password) {
    console.error('No password given.');
    process.exit(2);
  }
  const t0 = Date.now();
  try {
    const sum = await decryptVault({
      vault,
      out,
      password,
      onProgress: (p) => {
        if (p.event === 'file') console.log(`  ${p.path}  (${fmtBytes(p.size ?? 0)})`);
        else if (p.event === 'skip') console.log(`  ${p.path}  (already there, skipped)`);
        else if (p.event === 'error') console.error(`! ${p.path}: ${p.error}`);
      },
    });
    const secs = (Date.now() - t0) / 1000;
    console.log(
      `\nDone in ${secs.toFixed(1)} s: ${sum.files} files (${fmtBytes(sum.bytes)}), ${sum.folders} folders` +
        (sum.skipped ? `, ${sum.skipped} skipped` : '') +
        (sum.failed ? `, ${sum.failed} FAILED` : '') +
        ` -> ${path.resolve(out)}`,
    );
    process.exit(sum.failed ? 1 : 0);
  } catch (e: any) {
    console.error(e instanceof DecryptError ? `Error: ${e.message}` : e);
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) cli();
