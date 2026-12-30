import { useEffect, useState } from 'react';
import { type BackendConfig, type ServerInfo, serverInfo } from '../lib/api';
import { useT, type Key } from '../lib/i18n';

declare global {
  interface Window {
    /** Exposed by the desktop wrapper's preload script. */
    noneknoDesktop?: { pickFolder(): Promise<string | null> };
  }
}

const SOON = [
  { id: 'dropbox', name: 'Dropbox' },
  { id: 'gdrive', name: 'Google Drive' },
];

export function defaultBackend(type: BackendConfig['type']): BackendConfig {
  if (type === 'webdav') return { type: 'webdav', url: '', username: '', password: '' };
  if (type === 's3') return { type: 's3', endpoint: '', region: '', bucket: '', prefix: '', accessKeyId: '', secretAccessKey: '' };
  return type === 'smb' ? { type: 'smb', address: '', username: '', password: '', domain: '' } : { type: 'local', path: '' };
}

type Of<T extends BackendConfig['type']> = Extract<BackendConfig, { type: T }>;

/** First problem with a backend form, as a translation key. */
export function backendProblem(b: BackendConfig): Key | null {
  if (b.type === 'local') return b.path.trim() ? null : 'create.errPath';
  if (b.type === 'webdav') return /^https?:\/\/[^/]+/i.test(b.url.trim()) ? null : 'backend.errDavUrl';
  if (b.type === 's3') {
    if (!b.bucket.trim()) return 'backend.errBucket';
    if (!b.accessKeyId.trim() || !b.secretAccessKey) return 'backend.errKeys';
    return null;
  }
  if (!/^(\\\\|\/\/|smb:\/\/)?[^\\/]+[\\/]+[^\\/]+/i.test(b.address.trim())) return 'backend.errAddress';
  if (!b.username.trim()) return 'backend.errUser';
  return null;
}

export function normalizeBackend(b: BackendConfig): BackendConfig {
  if (b.type === 'local') return { ...b, path: b.path.trim() };
  if (b.type === 'webdav') return { type: 'webdav', url: b.url.trim(), username: b.username?.trim() || undefined, password: b.password || undefined };
  if (b.type === 's3') {
    return {
      type: 's3',
      endpoint: b.endpoint?.trim() || undefined,
      region: b.region?.trim() || undefined,
      bucket: b.bucket.trim(),
      prefix: b.prefix?.trim().replace(/^\/+|\/+$/g, '') || undefined,
      accessKeyId: b.accessKeyId.trim(),
      secretAccessKey: b.secretAccessKey,
      pathStyle: b.pathStyle,
    };
  }
  return { ...b, address: b.address.trim(), username: b.username.trim(), domain: b.domain?.trim() || undefined };
}

export function BackendFields({ value, onChange, disabled }: { value: BackendConfig; onChange: (v: BackendConfig) => void; disabled?: boolean }) {
  const t = useT();
  return (
    <fieldset className="stack" disabled={disabled}>
      <label>
        {t('backend.storage')}
        <select value={value.type} onChange={(e) => onChange(defaultBackend(e.target.value as BackendConfig['type']))}>
          <option value="local">{t('backend.local')}</option>
          <option value="smb">{t('backend.smb')}</option>
          <option value="s3">{t('backend.s3')}</option>
          <option value="webdav">{t('backend.webdav')}</option>
          {SOON.map((s) => (
            <option key={s.id} value={s.id} disabled>
              {t('backend.soon', { name: s.name })}
            </option>
          ))}
        </select>
      </label>
      {value.type === 'local' ? (
        <LocalFields value={value} onChange={onChange} />
      ) : value.type === 's3' ? (
        <S3Fields value={value} onChange={onChange} />
      ) : value.type === 'webdav' ? (
        <WebDavFields value={value} onChange={onChange} />
      ) : (
        <SmbFields value={value} onChange={onChange} />
      )}
    </fieldset>
  );
}

function LocalFields({ value, onChange }: { value: Extract<BackendConfig, { type: 'local' }>; onChange: (v: BackendConfig) => void }) {
  const t = useT();
  const desktop = window.noneknoDesktop;
  const [info, setInfo] = useState<ServerInfo | null>(null);
  useEffect(() => {
    serverInfo().then(setInfo, () => {});
  }, []);

  const win = info ? info.platform === 'win32' : navigator.platform.startsWith('Win');
  const roots = info?.localRoots ?? [];
  const example = roots.length
    ? `${roots[0].replace(/[\\/]$/, '')}${win ? '\\' : '/'}my-vault`
    : win
      ? 'E:\\vault  |  \\\\nas\\share\\vault'
      : '/mnt/nas/vault';

  return (
    <>
      <label>
        {t('backend.folder')}
        <div className="row">
          <input value={value.path} placeholder={t('backend.example', { path: example })} onChange={(e) => onChange({ ...value, path: e.target.value })} />
          {desktop && (
            <button
              type="button"
              onClick={async () => {
                const p = await desktop.pickFolder();
                if (p) onChange({ ...value, path: p });
              }}
            >
              {t('backend.browse')}
            </button>
          )}
        </div>
      </label>
      {!win && !desktop && (
        <p className="hint warn">
          {t('backend.linuxWarn')}
          {roots.length ? t('backend.linuxRoots', { roots: roots.join(', ') }) : t('backend.linuxNoRoots')}
        </p>
      )}
      <p className="hint">{t('backend.hint')}</p>
    </>
  );
}

function SmbFields({ value, onChange }: { value: Extract<BackendConfig, { type: 'smb' }>; onChange: (v: BackendConfig) => void }) {
  const t = useT();
  return (
    <>
      <label>
        {t('backend.smbAddress')}
        <input
          value={value.address}
          placeholder="\\nas\share\vault"
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => onChange({ ...value, address: e.target.value })}
        />
      </label>
      <p className="hint">{t('backend.smbAddressHint')}</p>
      <div className="row two">
        <label>
          {t('backend.smbUser')}
          <input value={value.username} autoComplete="off" spellCheck={false} onChange={(e) => onChange({ ...value, username: e.target.value })} />
        </label>
        <label>
          {t('backend.smbPassword')}
          <input type="password" value={value.password} autoComplete="new-password" onChange={(e) => onChange({ ...value, password: e.target.value })} />
        </label>
      </div>
      <details>
        <summary>{t('backend.smbAdvanced')}</summary>
        <label>
          {t('backend.smbDomain')}
          <input value={value.domain ?? ''} spellCheck={false} onChange={(e) => onChange({ ...value, domain: e.target.value })} />
        </label>
      </details>
      <p className="hint">{t('backend.smbSecurity')}</p>
    </>
  );
}

function S3Fields({ value, onChange }: { value: Of<'s3'>; onChange: (v: BackendConfig) => void }) {
  const t = useT();
  const set = (p: Partial<Of<'s3'>>) => onChange({ ...value, ...p });
  const custom = !!value.endpoint?.trim();
  return (
    <>
      <label>
        {t('backend.s3Endpoint')}
        <input
          value={value.endpoint ?? ''}
          placeholder="https://s3.eu-central-003.backblazeb2.com"
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => set({ endpoint: e.target.value })}
        />
      </label>
      <p className="hint">{t('backend.s3EndpointHint')}</p>
      <div className="row two">
        <label>
          {t('backend.s3Bucket')}
          <input value={value.bucket} spellCheck={false} autoComplete="off" onChange={(e) => set({ bucket: e.target.value })} />
        </label>
        <label>
          {t('backend.s3Prefix')}
          <input value={value.prefix ?? ''} placeholder="vault" spellCheck={false} autoComplete="off" onChange={(e) => set({ prefix: e.target.value })} />
        </label>
      </div>
      <div className="row two">
        <label>
          {t('backend.s3KeyId')}
          <input value={value.accessKeyId} spellCheck={false} autoComplete="off" onChange={(e) => set({ accessKeyId: e.target.value })} />
        </label>
        <label>
          {t('backend.s3Secret')}
          <input type="password" value={value.secretAccessKey} autoComplete="new-password" onChange={(e) => set({ secretAccessKey: e.target.value })} />
        </label>
      </div>
      <details>
        <summary>{t('backend.smbAdvanced')}</summary>
        <div className="stack">
          <label>
            {t('backend.s3Region')}
            <input value={value.region ?? ''} placeholder="us-east-1" spellCheck={false} onChange={(e) => set({ region: e.target.value })} />
          </label>
          <label className="check">
            <input type="checkbox" checked={value.pathStyle ?? custom} onChange={(e) => set({ pathStyle: e.target.checked })} />
            {t('backend.s3PathStyle')}
          </label>
        </div>
      </details>
      <p className="hint">{t('backend.s3Security')}</p>
    </>
  );
}

function WebDavFields({ value, onChange }: { value: Of<'webdav'>; onChange: (v: BackendConfig) => void }) {
  const t = useT();
  const set = (p: Partial<Of<'webdav'>>) => onChange({ ...value, ...p });
  return (
    <>
      <label>
        {t('backend.davUrl')}
        <input
          value={value.url}
          placeholder="https://cloud.example.com/remote.php/dav/files/me/vault"
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => set({ url: e.target.value })}
        />
      </label>
      <p className="hint">{t('backend.davUrlHint')}</p>
      <div className="row two">
        <label>
          {t('backend.smbUser')}
          <input value={value.username ?? ''} autoComplete="off" spellCheck={false} onChange={(e) => set({ username: e.target.value })} />
        </label>
        <label>
          {t('backend.smbPassword')}
          <input type="password" value={value.password ?? ''} autoComplete="new-password" onChange={(e) => set({ password: e.target.value })} />
        </label>
      </div>
      <p className="hint">{t('backend.davSecurity')}</p>
    </>
  );
}
