/** Thin client for the nonekno server. Only ciphertext and encrypted blobs cross this boundary. */

export class ApiError extends Error {
  constructor(
    public status: number,
    msg: string,
    public code?: string,
    public params?: Record<string, string | number>,
  ) {
    super(msg);
  }
}

async function call<T>(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const init: RequestInit = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    (init.headers as Record<string, string>)['Content-Type'] = 'application/json';
  }
  const r = await fetch(url, init);
  if (!r.ok) throw await toError(r);
  if (r.status === 204) return undefined as T;
  return r.json();
}

async function toError(r: Response): Promise<ApiError> {
  let msg = `${r.status} ${r.statusText}`;
  let code: string | undefined;
  let params: Record<string, string | number> | undefined;
  try {
    const j = await r.json();
    if (j?.error) msg = j.error;
    code = j?.code;
    params = j?.params;
  } catch {
    /* not json */
  }
  return new ApiError(r.status, msg, code, params);
}

export interface ServerInfo {
  platform: string;
  localRoots: string[];
  /** Auto-lock after this many minutes without activity; -1 = never. */
  idleTimeoutMinutes: number;
}
let infoPromise: Promise<ServerInfo> | null = null;
export const serverInfo = () => (infoPromise ??= call<ServerInfo>('GET', '/api/info'));

// --- profiles -----------------------------------------------------------------

export interface ProfileSummary {
  id: string;
  name: string;
  created: string;
}

export interface ProfileRecord {
  id: string;
  name: string;
  created: string;
  rev: number;
  kdf: import('./crypto').KdfParams;
  config: import('./crypto').Sealed;
}

export const listProfiles = () => call<ProfileSummary[]>('GET', '/api/profiles');
export const getProfile = (id: string) => call<ProfileRecord>('GET', `/api/profiles/${id}`);
export const createProfile = (p: Omit<ProfileRecord, 'created' | 'rev'> & { authToken: string }) =>
  call<ProfileRecord>('POST', '/api/profiles', p);
export const updateProfile = (
  id: string,
  authToken: string,
  body: { rev: number; config: import('./crypto').Sealed; kdf?: import('./crypto').KdfParams; newAuthToken?: string },
) => call<ProfileRecord>('PUT', `/api/profiles/${id}`, body, { 'X-Profile-Auth': authToken });
export const deleteProfile = (id: string, authToken: string) =>
  call<void>('DELETE', `/api/profiles/${id}`, undefined, { 'X-Profile-Auth': authToken });

// --- mounts ---------------------------------------------------------------------

export interface LocalBackendConfig {
  type: 'local';
  path: string;
}
export interface SmbBackendConfig {
  type: 'smb';
  /** \\server\share\folder */
  address: string;
  username: string;
  password: string;
  domain?: string;
}
export interface S3BackendConfig {
  type: 's3';
  /** Empty = Amazon S3. */
  endpoint?: string;
  region?: string;
  bucket: string;
  /** Folder inside the bucket. */
  prefix?: string;
  accessKeyId: string;
  secretAccessKey: string;
  pathStyle?: boolean;
}
export interface WebDavBackendConfig {
  type: 'webdav';
  /** The vault folder's address. */
  url: string;
  username?: string;
  password?: string;
}
export type BackendConfig = LocalBackendConfig | SmbBackendConfig | S3BackendConfig | WebDavBackendConfig;

export const openMount = (backend: BackendConfig) => call<{ mountId: string }>('POST', '/api/mounts', { backend });
export const heartbeat = (ids: string[]) => call<{ alive: string[] }>('POST', '/api/mounts/heartbeat', { ids });
export const releaseMounts = (ids: string[]) => call<void>('POST', '/api/mounts/release', { ids });
export function releaseMountsOnUnload(ids: string[]) {
  navigator.sendBeacon('/api/mounts/release', JSON.stringify({ ids }));
}

// --- objects ---------------------------------------------------------------------

export function objUrl(mountId: string, key: string): string {
  return `/api/m/${mountId}/obj?key=${encodeURIComponent(key)}`;
}

/** Fetch a whole object, or null when it does not exist. */
export async function getObject(mountId: string, key: string): Promise<Uint8Array<ArrayBuffer> | null> {
  const r = await fetch(objUrl(mountId, key));
  if (r.status === 404) return null;
  if (!r.ok) throw await toError(r);
  return new Uint8Array(await r.arrayBuffer());
}

export async function getRange(mountId: string, key: string, start: number, end: number): Promise<Uint8Array<ArrayBuffer>> {
  const r = await fetch(objUrl(mountId, key), { headers: { Range: `bytes=${start}-${end}` } });
  if (!r.ok) throw await toError(r);
  return new Uint8Array(await r.arrayBuffer());
}

export async function statObject(mountId: string, key: string): Promise<{ size: number } | null> {
  const r = await fetch(`/api/m/${mountId}/stat?key=${encodeURIComponent(key)}`);
  if (r.status === 404) return null;
  if (!r.ok) throw await toError(r);
  return r.json();
}

export async function putObject(mountId: string, key: string, data: Uint8Array<ArrayBuffer>): Promise<void> {
  const r = await fetch(objUrl(mountId, key), {
    method: 'PUT',
    body: data,
    headers: { 'Content-Type': 'application/octet-stream' },
  });
  if (!r.ok) throw await toError(r);
}

export async function deleteObject(mountId: string, key: string): Promise<void> {
  const r = await fetch(objUrl(mountId, key), { method: 'DELETE' });
  if (!r.ok && r.status !== 404) throw await toError(r);
}

// --- chunked uploads -------------------------------------------------------------

/** `key`: where the object goes once complete (lets S3 upload straight to it). */
export const beginUpload = (mountId: string, key: string) =>
  call<{ uploadId: string }>('POST', `/api/m/${mountId}/uploads?key=${encodeURIComponent(key)}`);

export async function uploadPart(mountId: string, uploadId: string, offset: number, data: Uint8Array<ArrayBuffer>, signal?: AbortSignal): Promise<number> {
  const r = await fetch(`/api/m/${mountId}/uploads/${uploadId}?offset=${offset}`, {
    method: 'PUT',
    body: data,
    headers: { 'Content-Type': 'application/octet-stream' },
    signal,
  });
  if (!r.ok) throw await toError(r);
  return (await r.json()).size;
}

export const completeUpload = (mountId: string, uploadId: string, key: string, size: number) =>
  call<void>('POST', `/api/m/${mountId}/uploads/${uploadId}/complete?key=${encodeURIComponent(key)}`, { size });

export const abortUpload = (mountId: string, uploadId: string) =>
  call<void>('DELETE', `/api/m/${mountId}/uploads/${uploadId}`).catch(() => {});
