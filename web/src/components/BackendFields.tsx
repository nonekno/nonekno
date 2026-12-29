import { useEffect, useState } from 'react';
import { type BackendConfig, type ServerInfo, serverInfo } from '../lib/api';

declare global {
  interface Window {
    /** Exposed by the desktop wrapper's preload script. */
    noneknoDesktop?: { pickFolder(): Promise<string | null> };
  }
}

const TYPES = [
  { id: 'local', label: 'Folder lokalny / NAS', enabled: true },
  { id: 's3', label: 'S3 (wkrótce)', enabled: false },
  { id: 'webdav', label: 'WebDAV (wkrótce)', enabled: false },
  { id: 'dropbox', label: 'Dropbox (wkrótce)', enabled: false },
  { id: 'gdrive', label: 'Google Drive (wkrótce)', enabled: false },
];

export function BackendFields({ value, onChange, disabled }: { value: BackendConfig; onChange: (v: BackendConfig) => void; disabled?: boolean }) {
  const desktop = window.noneknoDesktop;
  const [info, setInfo] = useState<ServerInfo | null>(null);
  useEffect(() => {
    serverInfo().then(setInfo, () => {});
  }, []);

  const win = info ? info.platform === 'win32' : navigator.platform.startsWith('Win');
  const roots = info?.localRoots ?? [];
  const placeholder = roots.length
    ? `np. ${roots[0].replace(/[\\/]$/, '')}${win ? '\\' : '/'}moj-sejf`
    : win
      ? 'np. E:\\vault  lub  \\\\nas\\share\\sejf'
      : 'np. /mnt/nas/sejf';

  return (
    <fieldset className="stack" disabled={disabled}>
      <label>
        Magazyn
        <select value={value.type} onChange={() => {}}>
          {TYPES.map((t) => (
            <option key={t.id} value={t.id} disabled={!t.enabled}>
              {t.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Folder sejfu
        <div className="row">
          <input value={value.path} placeholder={placeholder} onChange={(e) => onChange({ ...value, path: e.target.value })} />
          {desktop && (
            <button
              type="button"
              onClick={async () => {
                const p = await desktop.pickFolder();
                if (p) onChange({ ...value, path: p });
              }}
            >
              Wybierz…
            </button>
          )}
        </div>
      </label>
      {!win && !desktop && (
        <p className="hint warn">
          Serwer działa na Linuxie (np. w kontenerze), więc nie widzi dysków Windows (C:, E:…).
          {roots.length
            ? ` Dostępne są tylko foldery w: ${roots.join(', ')}. Wolumeny montuje się w docker-compose.yml.`
            : ' Podaj ścieżkę widoczną dla serwera.'}
        </p>
      )}
      <p className="hint">
        Pusty lub nieistniejący folder: powstanie nowy sejf. Folder z istniejącym sejfem: sejf zostanie podpięty.
      </p>
    </fieldset>
  );
}
