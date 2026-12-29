import { type Entry, type Vault, kindOf } from '../lib/vault';
import { formatBytes, formatDate } from '../lib/format';
import { Icon } from './icons';

const KIND_LABEL: Record<string, string> = {
  folder: 'Folder',
  image: 'Obraz',
  video: 'Wideo',
  audio: 'Audio',
  text: 'Tekst',
  pdf: 'PDF',
  other: 'Plik',
};

export function Sidebar({
  vault,
  entries,
  onClose,
  onOpen,
  onDownload,
  onRename,
  onMove,
  onDelete,
}: {
  vault: Vault;
  entries: Entry[];
  onClose: () => void;
  onOpen: (e: Entry) => void;
  onDownload: (e: Entry) => void;
  onRename: (e: Entry) => void;
  onMove: (ids: string[]) => void;
  onDelete: (ids: string[]) => void;
}) {
  const single = entries.length === 1 ? entries[0] : null;
  const ids = entries.map((e) => e.id);
  const kind = single ? kindOf(single) : null;
  const location = single ? ['Sejf', ...vault.pathOf(single.parent).map((p) => p.name)].join(' / ') : '';
  const totalBytes = entries.reduce((n, e) => n + (e.type === 'file' ? (e.size ?? 0) : 0), 0);
  const folders = entries.filter((e) => e.type === 'folder').length;

  return (
    <aside className="sidebar" onClick={(e) => e.stopPropagation()}>
      <div className="sidebar-head">
        <span className="muted">{single ? 'Szczegóły' : `Zaznaczono: ${entries.length}`}</span>
        <button className="icon-btn" title="Odznacz (Esc)" onClick={onClose}>
          <Icon name="close" size={16} />
        </button>
      </div>

      {single ? (
        <>
          <div className={'sidebar-icon k-' + kind}>
            <Icon name={kind!} size={56} />
          </div>
          <div className="sidebar-name">{single.name}</div>
          <dl className="info">
            <dt>Typ</dt>
            <dd>{KIND_LABEL[kind!]}{single.type === 'file' && single.mime ? <span className="muted"> · {single.mime}</span> : null}</dd>
            {single.type === 'file' ? (
              <>
                <dt>Rozmiar</dt>
                <dd>{formatBytes(single.size ?? 0)}</dd>
              </>
            ) : (
              <>
                <dt>Zawartość</dt>
                <dd>{vault.children(single.id).length} el.</dd>
              </>
            )}
            <dt>Zmieniono</dt>
            <dd>{formatDate(single.mtime)}</dd>
            <dt>Położenie</dt>
            <dd>{location}</dd>
          </dl>
        </>
      ) : (
        <dl className="info">
          <dt>Pliki</dt>
          <dd>{entries.length - folders}</dd>
          <dt>Foldery</dt>
          <dd>{folders}</dd>
          <dt>Rozmiar plików</dt>
          <dd>{formatBytes(totalBytes)}</dd>
        </dl>
      )}

      <div className="sidebar-actions">
        {single && (
          <button className="primary" onClick={() => onOpen(single)}>
            <Icon name={single.type === 'folder' ? 'folder' : 'right'} /> Otwórz
          </button>
        )}
        {single?.type === 'file' && (
          <button onClick={() => onDownload(single)} title="Pobierz odszyfrowany plik">
            <Icon name="download" /> Pobierz
          </button>
        )}
        {single && (
          <button onClick={() => onRename(single)}>
            <Icon name="edit" /> Zmień nazwę
          </button>
        )}
        <button onClick={() => onMove(ids)}>
          <Icon name="move" /> Przenieś
        </button>
        <button className="danger" onClick={() => onDelete(ids)}>
          <Icon name="trash" /> Usuń
        </button>
      </div>
    </aside>
  );
}
