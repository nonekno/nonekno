/**
 * A vault inside a storage backend:
 *
 *   nonekno.vault      JSON header: vault id, KDF params, master key wrapped with the password
 *   index.nkv          encrypted index: the whole folder tree, names, sizes, types, file keys
 *   index.bak.nkv      previous index (recovery)
 *   d/<xx>/<id>        encrypted file contents (NKF1); <id> is random, names are only in the index
 */
import * as api from './api';
import {
  DEFAULT_CHUNK,
  type KdfParams,
  type Sealed,
  buildHeader,
  chunkCount,
  concat,
  decodeUtf8,
  decryptBuffer,
  deriveRoot,
  encryptBuffer,
  encryptChunk,
  fromB64,
  hkdf,
  importAesKey,
  newFileKey,
  newKdfParams,
  randomBytes,
  randomId,
  seal,
  toB64,
  unseal,
  utf8,
} from './crypto';
import { streamUrl } from './stream';
import { I18nError } from './i18n';

export const VAULT_HEADER = 'nonekno.vault';
const INDEX = 'index.nkv';
const INDEX_BAK = 'index.bak.nkv';
const PART_CHUNKS = 128; // 8 MiB of plaintext per upload request

interface VaultHeader {
  format: 'nonekno-vault';
  version: 1;
  id: string;
  created: string;
  kdf: KdfParams;
  masterKey: Sealed;
}

export interface Entry {
  id: string;
  type: 'file' | 'folder';
  name: string;
  parent: string | null;
  mtime: number;
  /** Free-form labels (encrypted with the index like everything else). */
  tags?: string[];
  // files only:
  size?: number;
  mime?: string;
  key?: string; // base64 raw file key (also wrapped in the file header)
  chunkSize?: number;
}

interface IndexDoc {
  format: 'nonekno-index';
  version: 1;
  updated: number;
  entries: Record<string, Entry>;
}

/** Vault errors carry a translation key (see i18n.ts). */
export const VaultError = I18nError;

const vaultAad = (id: string) => `nonekno/vault/${id}`;

async function vaultKek(password: string, kdf: KdfParams): Promise<CryptoKey> {
  return importAesKey(await hkdf(await deriveRoot(password, kdf), 'nonekno/vault/kek'));
}

function dataKey(id: string): string {
  return `d/${id.slice(0, 2)}/${id}`;
}

async function readHeader(mountId: string): Promise<VaultHeader | null> {
  const raw = await api.getObject(mountId, VAULT_HEADER);
  if (!raw) return null;
  const h = JSON.parse(decodeUtf8(raw)) as VaultHeader;
  if (h.format !== 'nonekno-vault' || h.version !== 1) throw new VaultError('err.vaultFormat');
  return h;
}

export async function vaultExists(mountId: string): Promise<boolean> {
  return (await api.statObject(mountId, VAULT_HEADER)) !== null;
}

/** Create a new vault in an empty location. Returns its id and master key. */
export async function createVault(mountId: string, password: string): Promise<{ vaultId: string; masterKey: string }> {
  if (await vaultExists(mountId)) throw new VaultError('err.vaultExists');
  const id = randomId();
  const masterRaw = randomBytes(32);
  const kdf = newKdfParams();
  const header: VaultHeader = {
    format: 'nonekno-vault',
    version: 1,
    id,
    created: new Date().toISOString(),
    kdf,
    masterKey: await seal(await vaultKek(password, kdf), masterRaw, vaultAad(id)),
  };
  const master = await importAesKey(masterRaw);
  const index: IndexDoc = { format: 'nonekno-index', version: 1, updated: Date.now(), entries: {} };
  await api.putObject(mountId, INDEX, await encryptBuffer(master, utf8(JSON.stringify(index))));
  await api.putObject(mountId, VAULT_HEADER, utf8(JSON.stringify(header, null, 2)));
  return { vaultId: id, masterKey: toB64(masterRaw) };
}

/** Unlock an existing vault with its password (attaching it to a new profile). */
export async function unlockVaultWithPassword(mountId: string, password: string): Promise<{ vaultId: string; masterKey: string }> {
  const h = await readHeader(mountId);
  if (!h) throw new VaultError('err.noVault');
  try {
    const raw = await unseal(await vaultKek(password, h.kdf), h.masterKey, vaultAad(h.id));
    return { vaultId: h.id, masterKey: toB64(raw) };
  } catch {
    throw new VaultError('err.vaultPassword');
  }
}

/** Re-wrap the master key under a new password. Data is not re-encrypted. */
export async function rewrapVault(mountId: string, masterKey: string, newPassword: string): Promise<void> {
  const h = await readHeader(mountId);
  if (!h) throw new VaultError('err.noVault');
  h.kdf = newKdfParams();
  h.masterKey = await seal(await vaultKek(newPassword, h.kdf), fromB64(masterKey), vaultAad(h.id));
  await api.putObject(mountId, VAULT_HEADER, utf8(JSON.stringify(h, null, 2)));
}

export interface UploadProgress {
  done: number;
  total: number;
}

export class Vault {
  private doc!: IndexDoc;
  private lastCipher: Uint8Array<ArrayBuffer> | null = null;
  private saving: Promise<void> = Promise.resolve();
  private listeners = new Set<() => void>();
  version = 0;

  private constructor(
    readonly mountId: string,
    readonly id: string,
    private readonly master: CryptoKey,
  ) {}

  static async open(mountId: string, vaultId: string, masterKey: string): Promise<Vault> {
    const h = await readHeader(mountId);
    if (!h) throw new VaultError('err.vaultNotFound');
    if (h.id !== vaultId) throw new VaultError('err.otherVault');
    const v = new Vault(mountId, vaultId, await importAesKey(fromB64(masterKey)));
    await v.reload();
    return v;
  }

  async reload(): Promise<void> {
    for (const key of [INDEX, INDEX_BAK]) {
      const ct = await api.getObject(this.mountId, key);
      if (!ct) continue;
      try {
        const doc = JSON.parse(decodeUtf8(await decryptBuffer(this.master, ct))) as IndexDoc;
        if (doc.format !== 'nonekno-index') throw new Error('format');
        this.doc = doc;
        this.lastCipher = ct;
        if (key === INDEX_BAK) console.warn('nonekno: main index damaged, using the backup');
        this.changed();
        return;
      } catch (e) {
        console.warn(`nonekno: cannot read ${key}`, e);
      }
    }
    throw new VaultError('err.index');
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed() {
    this.version++;
    for (const l of this.listeners) l();
  }

  /** Persist the index. Saves are serialized; the previous version goes to index.bak.nkv. */
  private save(): Promise<void> {
    this.doc.updated = Date.now();
    const snapshot = JSON.stringify(this.doc);
    this.changed();
    const run = async () => {
      const ct = await encryptBuffer(this.master, utf8(snapshot));
      if (this.lastCipher) await api.putObject(this.mountId, INDEX_BAK, this.lastCipher);
      await api.putObject(this.mountId, INDEX, ct);
      this.lastCipher = ct;
    };
    this.pendingSaves++;
    const p = this.saving.then(run, run);
    this.saving = p.finally(() => this.pendingSaves--);
    return p;
  }

  pendingSaves = 0;

  /** Wait until every index change has been written. */
  async flush(): Promise<void> {
    while (this.pendingSaves > 0) await this.saving.catch(() => {});
  }

  // --- queries --------------------------------------------------------------------

  get(id: string): Entry | undefined {
    return this.doc.entries[id];
  }

  children(parent: string | null): Entry[] {
    return Object.values(this.doc.entries)
      .filter((e) => e.parent === parent)
      .sort((a, b) => (a.type !== b.type ? (a.type === 'folder' ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true })));
  }

  folders(): Entry[] {
    return Object.values(this.doc.entries).filter((e) => e.type === 'folder');
  }

  pathOf(id: string | null): Entry[] {
    const out: Entry[] = [];
    let cur = id ? this.doc.entries[id] : undefined;
    while (cur) {
      out.unshift(cur);
      cur = cur.parent ? this.doc.entries[cur.parent] : undefined;
    }
    return out;
  }

  stats(): { files: number; folders: number; bytes: number } {
    let files = 0;
    let folders = 0;
    let bytes = 0;
    for (const e of Object.values(this.doc.entries)) {
      if (e.type === 'folder') folders++;
      else {
        files++;
        bytes += e.size ?? 0;
      }
    }
    return { files, folders, bytes };
  }

  /** Every tag used in the vault with its number of entries, most used first. */
  allTags(): { tag: string; count: number }[] {
    const m = new Map<string, { tag: string; count: number }>();
    for (const e of Object.values(this.doc.entries)) {
      for (const t of e.tags ?? []) {
        const k = t.toLocaleLowerCase();
        const cur = m.get(k);
        if (cur) cur.count++;
        else m.set(k, { tag: t, count: 1 });
      }
    }
    return [...m.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  }

  /** All entries (anywhere in the vault) carrying a tag, case-insensitive. */
  byTag(tag: string): Entry[] {
    const k = tag.toLocaleLowerCase();
    return Object.values(this.doc.entries)
      .filter((e) => e.tags?.some((t) => t.toLocaleLowerCase() === k))
      .sort((a, b) => (a.type !== b.type ? (a.type === 'folder' ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true })));
  }

  async addTags(ids: string[], tags: string[]): Promise<void> {
    const clean = tags.map(validateTag).filter(Boolean) as string[];
    if (!clean.length) return;
    let changed = false;
    for (const id of ids) {
      const e = this.doc.entries[id];
      if (!e) continue;
      const cur = e.tags ?? [];
      for (const t of clean) {
        // Reuse the spelling already used elsewhere in the vault, so "Wakacje" and "wakacje" stay one tag.
        const canonical = this.allTags().find((x) => x.tag.toLocaleLowerCase() === t.toLocaleLowerCase())?.tag ?? t;
        if (!cur.some((c) => c.toLocaleLowerCase() === t.toLocaleLowerCase())) {
          cur.push(canonical);
          changed = true;
        }
      }
      e.tags = cur;
    }
    if (changed) await this.save();
  }

  async removeTag(ids: string[], tag: string): Promise<void> {
    const k = tag.toLocaleLowerCase();
    let changed = false;
    for (const id of ids) {
      const e = this.doc.entries[id];
      if (!e?.tags) continue;
      const next = e.tags.filter((t) => t.toLocaleLowerCase() !== k);
      if (next.length !== e.tags.length) {
        changed = true;
        if (next.length) e.tags = next;
        else delete e.tags;
      }
    }
    if (changed) await this.save();
  }

  private descendants(id: string): Entry[] {
    const out: Entry[] = [];
    const walk = (pid: string) => {
      for (const c of Object.values(this.doc.entries)) {
        if (c.parent === pid) {
          out.push(c);
          if (c.type === 'folder') walk(c.id);
        }
      }
    };
    walk(id);
    return out;
  }

  private nameTaken(parent: string | null, name: string, except?: string): boolean {
    const n = name.toLocaleLowerCase();
    return Object.values(this.doc.entries).some((e) => e.parent === parent && e.id !== except && e.name.toLocaleLowerCase() === n);
  }

  /** "photo.jpg" -> "photo (2).jpg" if taken. */
  uniqueName(parent: string | null, name: string): string {
    if (!this.nameTaken(parent, name)) return name;
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    for (let i = 2; ; i++) {
      const cand = `${base} (${i})${ext}`;
      if (!this.nameTaken(parent, cand)) return cand;
    }
  }

  // --- mutations ------------------------------------------------------------------

  async mkdir(parent: string | null, name: string): Promise<Entry> {
    name = validateName(name);
    if (this.nameTaken(parent, name)) throw new VaultError('err.nameExists', { name });
    const e: Entry = { id: randomId(), type: 'folder', name, parent, mtime: Date.now() };
    this.doc.entries[e.id] = e;
    await this.save();
    return e;
  }

  /** Find or create a folder path like ["a", "b"] under parent (for folder uploads). */
  async ensurePath(parent: string | null, parts: string[]): Promise<string | null> {
    let cur = parent;
    let created = false;
    for (const p of parts) {
      const name = validateName(p);
      const existing = Object.values(this.doc.entries).find(
        (e) => e.parent === cur && e.type === 'folder' && e.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
      );
      if (existing) cur = existing.id;
      else {
        const e: Entry = { id: randomId(), type: 'folder', name: this.uniqueName(cur, name), parent: cur, mtime: Date.now() };
        this.doc.entries[e.id] = e;
        cur = e.id;
        created = true;
      }
    }
    if (created) await this.save();
    return cur;
  }

  async rename(id: string, name: string): Promise<void> {
    const e = this.doc.entries[id];
    if (!e) return;
    name = validateName(name);
    if (this.nameTaken(e.parent, name, id)) throw new VaultError('err.nameExists', { name });
    e.name = name;
    e.mtime = Date.now();
    await this.save();
  }

  async move(ids: string[], target: string | null): Promise<void> {
    for (const id of ids) {
      const e = this.doc.entries[id];
      if (!e || e.parent === target) continue;
      if (target && (target === id || this.descendants(id).some((d) => d.id === target))) {
        throw new VaultError('err.moveIntoSelf', { name: e.name });
      }
      e.name = this.uniqueName(target, e.name);
      e.parent = target;
    }
    await this.save();
  }

  async remove(ids: string[]): Promise<void> {
    const doomed = new Map<string, Entry>();
    for (const id of ids) {
      const e = this.doc.entries[id];
      if (!e) continue;
      doomed.set(id, e);
      for (const d of this.descendants(id)) doomed.set(d.id, d);
    }
    for (const id of doomed.keys()) delete this.doc.entries[id];
    // Index first: a crash leaves orphaned ciphertext, never dangling entries.
    await this.save();
    for (const e of doomed.values()) {
      if (e.type === 'file') await api.deleteObject(this.mountId, dataKey(e.id)).catch(() => {});
    }
  }

  /** Encrypt a local file on the fly and upload it in parts. */
  async upload(
    file: Blob,
    name: string,
    parent: string | null,
    onProgress?: (p: UploadProgress) => void,
    signal?: AbortSignal,
  ): Promise<Entry> {
    name = validateName(name);
    const id = randomId();
    const key = dataKey(id);
    const fk = await newFileKey();
    const cs = DEFAULT_CHUNK;
    const header = await buildHeader(this.master, fk, cs);
    const n = chunkCount(file.size, cs);
    const { uploadId } = await api.beginUpload(this.mountId);
    onProgress?.({ done: 0, total: file.size });
    try {
      let offset = 0;
      let pending: Promise<void> | null = null;
      for (let c0 = 0; c0 < n; c0 += PART_CHUNKS) {
        signal?.throwIfAborted();
        const c1 = Math.min(n, c0 + PART_CHUNKS);
        const slab = new Uint8Array(await file.slice(c0 * cs, Math.min(file.size, c1 * cs)).arrayBuffer());
        const parts: Uint8Array[] = c0 === 0 ? [header] : [];
        for (let i = c0; i < c1; i++) {
          parts.push(await encryptChunk(fk, i, i === n - 1, slab.subarray((i - c0) * cs, (i - c0 + 1) * cs)));
        }
        const body = concat(parts);
        if (pending) await pending; // encrypt next part while the previous one uploads
        const at = offset;
        offset += body.length;
        const doneBytes = Math.min(file.size, c1 * cs);
        pending = sendPart(this.mountId, uploadId, at, body, signal).then(() => onProgress?.({ done: doneBytes, total: file.size }));
        pending.catch(() => {}); // handled when awaited
      }
      await pending;
      await api.completeUpload(this.mountId, uploadId, key, offset);
    } catch (e) {
      await api.abortUpload(this.mountId, uploadId);
      throw e;
    }
    const entry: Entry = {
      id,
      type: 'file',
      name: this.uniqueName(parent, name),
      parent,
      mtime: Date.now(),
      size: file.size,
      mime: file.type || guessMime(name),
      key: toB64(fk.raw),
      chunkSize: cs,
    };
    this.doc.entries[id] = entry;
    await this.save();
    return entry;
  }

  /** Same-origin URL served by the service worker, decrypting on the fly. */
  url(e: Entry, opts: { download?: boolean } = {}): string {
    if (e.type !== 'file' || !e.key) throw new VaultError('err.notFile');
    return streamUrl(
      {
        mountId: this.mountId,
        key: dataKey(e.id),
        size: e.size ?? 0,
        chunkSize: e.chunkSize ?? DEFAULT_CHUNK,
        fileKey: e.key,
        mime: e.mime || guessMime(e.name),
        name: e.name,
      },
      opts,
    );
  }

  async readText(e: Entry, maxBytes = 5 * 1024 * 1024): Promise<{ text: string; truncated: boolean }> {
    if (!e.size) return { text: '', truncated: false };
    const r = await fetch(this.url(e), { headers: { Range: `bytes=0-${maxBytes - 1}` } });
    if (!r.ok) throw new VaultError('err.read', { status: r.status });
    const buf = new Uint8Array(await r.arrayBuffer());
    return { text: new TextDecoder().decode(buf), truncated: (e.size ?? 0) > maxBytes };
  }
}

async function sendPart(mountId: string, uploadId: string, offset: number, body: Uint8Array<ArrayBuffer>, signal?: AbortSignal) {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    signal?.throwIfAborted();
    try {
      const size = await api.uploadPart(mountId, uploadId, offset, body, signal);
      if (size !== offset + body.length) throw new Error('Upload size mismatch');
      return;
    } catch (e) {
      if (signal?.aborted || (e instanceof api.ApiError && e.status < 500 && e.status !== 409)) throw e;
      lastErr = e;
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    }
  }
  throw lastErr;
}

export function validateName(name: string): string {
  const n = name.trim();
  if (!n) throw new VaultError('err.nameEmpty');
  if (n.length > 255) throw new VaultError('err.nameLong');
  if (/[/\\\u0000]/.test(n)) throw new VaultError('err.nameSlash');
  if (n === '.' || n === '..') throw new VaultError('err.nameBad');
  return n;
}

/** Normalize a tag: trimmed, single spaces, no leading '#', 1–48 chars. Returns null if empty. */
export function validateTag(tag: string): string | null {
  const t = tag.replace(/^#+/, '').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (t.length > 48) throw new VaultError('err.tagLong');
  return t;
}

const MIME: Record<string, string> = {
  txt: 'text/plain', md: 'text/markdown', log: 'text/plain', csv: 'text/csv', json: 'application/json',
  xml: 'application/xml', html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript',
  ts: 'text/plain', py: 'text/plain', ini: 'text/plain', yaml: 'text/yaml', yml: 'text/yaml', srt: 'text/plain', vtt: 'text/vtt',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  bmp: 'image/bmp', svg: 'image/svg+xml', ico: 'image/x-icon', heic: 'image/heic',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska', ogv: 'video/ogg', avi: 'video/x-msvideo',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac',
  pdf: 'application/pdf',
};

export function guessMime(name: string): string {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  return MIME[ext] ?? 'application/octet-stream';
}

export type Kind = 'folder' | 'image' | 'video' | 'audio' | 'text' | 'pdf' | 'other';

export function kindOf(e: Entry): Kind {
  if (e.type === 'folder') return 'folder';
  const m = e.mime || guessMime(e.name);
  if (m === 'image/heic') return 'other';
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  if (m === 'application/pdf') return 'pdf';
  if (m.startsWith('text/') || /json|xml|yaml|javascript/.test(m)) return 'text';
  return 'other';
}
