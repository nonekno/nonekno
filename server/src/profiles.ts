import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * A profile (account) as stored by the server. Everything sensitive lives in
 * `config`, which is AES-GCM encrypted in the browser with a key derived from
 * the profile password; the server cannot read it.
 *
 * `authHash` = SHA-256(authToken), where authToken is derived from the password
 * in the browser. Changing or deleting a profile requires presenting authToken,
 * so nobody without the password can overwrite or delete someone's profile.
 */
export interface StoredProfile {
  id: string;
  name: string;
  created: string;
  rev: number;
  kdf: unknown;
  config: unknown;
  authHash: string;
}

export type PublicProfile = Omit<StoredProfile, 'authHash'>;

const ID_RE = /^[a-f0-9]{32}$/;

export class ProfileError extends Error {
  constructor(
    public status: number,
    msg: string,
    public code?: string,
  ) {
    super(msg);
  }
}

function sha256hex(s: string): string {
  return createHash('sha256').update(s, 'utf8').digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ab.length === bb.length && ab.length > 0 && timingSafeEqual(ab, bb);
}

export class ProfileStore {
  constructor(private readonly dir: string) {}

  private file(id: string): string {
    if (!ID_RE.test(id)) throw new ProfileError(400, 'Invalid profile id');
    return path.join(this.dir, `${id}.json`);
  }

  async init(): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true });
  }

  private async read(id: string): Promise<StoredProfile> {
    try {
      return JSON.parse(await fs.readFile(this.file(id), 'utf8'));
    } catch (e: any) {
      if (e?.code === 'ENOENT') throw new ProfileError(404, 'The profile does not exist', 'profileNotFound');
      throw e;
    }
  }

  private async write(p: StoredProfile): Promise<void> {
    const file = this.file(p.id);
    const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(p, null, 2), 'utf8');
    await fs.rename(tmp, file);
  }

  private static strip(p: StoredProfile): PublicProfile {
    const { authHash: _, ...rest } = p;
    return rest;
  }

  async list(): Promise<{ id: string; name: string; created: string }[]> {
    const out: { id: string; name: string; created: string }[] = [];
    for (const f of await fs.readdir(this.dir)) {
      if (!/^[a-f0-9]{32}\.json$/.test(f)) continue;
      try {
        const p: StoredProfile = JSON.parse(await fs.readFile(path.join(this.dir, f), 'utf8'));
        out.push({ id: p.id, name: p.name, created: p.created });
      } catch {
        /* skip unreadable */
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  async get(id: string): Promise<PublicProfile> {
    return ProfileStore.strip(await this.read(id));
  }

  async create(input: { id: string; name: string; kdf: unknown; config: unknown; authToken: string }): Promise<PublicProfile> {
    const name = validName(input.name);
    if (!input.kdf || !input.config || typeof input.authToken !== 'string') {
      throw new ProfileError(400, 'Incomplete profile data');
    }
    const existing = await this.list();
    if (existing.some((p) => p.id === input.id)) throw new ProfileError(409, 'The profile already exists', 'profileExists');
    if (existing.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      throw new ProfileError(409, 'A profile with this name already exists', 'profileNameExists');
    }
    const p: StoredProfile = {
      id: input.id,
      name,
      created: new Date().toISOString(),
      rev: 1,
      kdf: input.kdf,
      config: input.config,
      authHash: sha256hex(input.authToken),
    };
    this.file(p.id);
    await this.write(p);
    return ProfileStore.strip(p);
  }

  private async authorize(id: string, authToken: unknown): Promise<StoredProfile> {
    const p = await this.read(id);
    if (typeof authToken !== 'string' || !safeEqualHex(sha256hex(authToken), p.authHash)) {
      throw new ProfileError(403, 'Not allowed to change this profile', 'profileForbidden');
    }
    return p;
  }

  /** Replace encrypted config (and optionally kdf/auth when the password changes). */
  async update(
    id: string,
    authToken: unknown,
    input: { rev: number; kdf?: unknown; config: unknown; newAuthToken?: string },
  ): Promise<PublicProfile> {
    const p = await this.authorize(id, authToken);
    if (input.rev !== p.rev) throw new ProfileError(409, 'The profile was changed in the meantime', 'profileConflict');
    if (!input.config) throw new ProfileError(400, 'Missing configuration');
    p.config = input.config;
    if (input.kdf) p.kdf = input.kdf;
    if (input.newAuthToken) p.authHash = sha256hex(input.newAuthToken);
    p.rev += 1;
    await this.write(p);
    return ProfileStore.strip(p);
  }

  async delete(id: string, authToken: unknown): Promise<void> {
    await this.authorize(id, authToken);
    await fs.rm(this.file(id), { force: true });
  }
}

function validName(name: unknown): string {
  if (typeof name !== 'string') throw new ProfileError(400, 'Missing profile name');
  const n = name.trim();
  if (n.length < 1 || n.length > 64) throw new ProfileError(400, 'Profile name: 1–64 characters');
  return n;
}
