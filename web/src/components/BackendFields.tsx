import { useEffect, useState } from 'react';
import { type BackendConfig, type ServerInfo, serverInfo } from '../lib/api';
import { useT } from '../lib/i18n';

declare global {
  interface Window {
    /** Exposed by the desktop wrapper's preload script. */
    noneknoDesktop?: { pickFolder(): Promise<string | null> };
  }
}

const SOON = [
  { id: 's3', name: 'S3' },
  { id: 'webdav', name: 'WebDAV' },
  { id: 'dropbox', name: 'Dropbox' },
  { id: 'gdrive', name: 'Google Drive' },
];

export function BackendFields({ value, onChange, disabled }: { value: BackendConfig; onChange: (v: BackendConfig) => void; disabled?: boolean }) {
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
    <fieldset className="stack" disabled={disabled}>
      <label>
        {t('backend.storage')}
        <select value={value.type} onChange={() => {}}>
          <option value="local">{t('backend.local')}</option>
          {SOON.map((s) => (
            <option key={s.id} value={s.id} disabled>
              {t('backend.soon', { name: s.name })}
            </option>
          ))}
        </select>
      </label>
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
    </fieldset>
  );
}
