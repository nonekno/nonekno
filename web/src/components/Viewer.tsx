import { useEffect, useState } from 'react';
import { type Entry, type Vault, kindOf } from '../lib/vault';
import { formatBytes } from '../lib/format';
import { Icon } from './icons';

export function Viewer({
  vault,
  entry,
  siblings,
  onNavigate,
  onClose,
  onDownload,
}: {
  vault: Vault;
  entry: Entry;
  siblings: Entry[];
  onNavigate: (id: string) => void;
  onClose: () => void;
  onDownload: (e: Entry) => void;
}) {
  const idx = siblings.findIndex((s) => s.id === entry.id);
  const prev = idx > 0 ? siblings[idx - 1] : null;
  const next = idx >= 0 && idx < siblings.length - 1 ? siblings[idx + 1] : null;
  const kind = kindOf(entry);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'VIDEO' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && prev) onNavigate(prev.id);
      else if (e.key === 'ArrowRight' && next) onNavigate(next.id);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [prev, next, onClose, onNavigate]);

  return (
    <div className="viewer" onClick={onClose}>
      <div className="viewer-bar" onClick={(e) => e.stopPropagation()}>
        <span className={'k-' + kind}>
          <Icon name={kind} />
        </span>
        <strong className="viewer-title">{entry.name}</strong>
        <span className="muted">
          {formatBytes(entry.size ?? 0)}
          {siblings.length > 1 && idx >= 0 && ` · ${idx + 1}/${siblings.length}`}
        </span>
        <div className="spacer" />
        <button onClick={() => onDownload(entry)}>
          <Icon name="download" /> Pobierz
        </button>
        <button className="icon-btn" onClick={onClose} title="Zamknij (Esc)">
          <Icon name="close" />
        </button>
      </div>
      <div className="viewer-body" onClick={(e) => e.stopPropagation()}>
        {prev && (
          <button className="nav left" onClick={() => onNavigate(prev.id)} title="Poprzedni (←)">
            <Icon name="left" size={28} />
          </button>
        )}
        <Content key={entry.id} vault={vault} entry={entry} onDownload={onDownload} />
        {next && (
          <button className="nav right" onClick={() => onNavigate(next.id)} title="Następny (→)">
            <Icon name="right" size={28} />
          </button>
        )}
      </div>
    </div>
  );
}

function Content({ vault, entry, onDownload }: { vault: Vault; entry: Entry; onDownload: (e: Entry) => void }) {
  const kind = kindOf(entry);
  const url = vault.url(entry);
  const [failed, setFailed] = useState(false);

  if (failed) return <Unsupported entry={entry} onDownload={onDownload} reason="Przeglądarka nie potrafi odtworzyć tego formatu." />;

  switch (kind) {
    case 'image':
      return <img className="media" src={url} alt={entry.name} onError={() => setFailed(true)} />;
    case 'video':
      return <video className="media" src={url} controls autoPlay onError={() => setFailed(true)} />;
    case 'audio':
      return (
        <div className="audio-box">
          <Icon name="audio" size={64} />
          <div className="audio-name">{entry.name}</div>
          <audio src={url} controls autoPlay onError={() => setFailed(true)} />
        </div>
      );
    case 'pdf':
      return <iframe className="media doc" src={url} title={entry.name} />;
    case 'text':
      return <TextView vault={vault} entry={entry} />;
    default:
      return <Unsupported entry={entry} onDownload={onDownload} reason="Podgląd tego typu pliku nie jest dostępny." />;
  }
}

function TextView({ vault, entry }: { vault: Vault; entry: Entry }) {
  const [state, setState] = useState<{ text: string; truncated: boolean } | { error: string } | null>(null);
  useEffect(() => {
    vault.readText(entry).then(setState, (e) => setState({ error: String(e?.message ?? e) }));
  }, [vault, entry]);
  if (!state) return <div className="muted">Odszyfrowywanie…</div>;
  if ('error' in state) return <div className="error">{state.error}</div>;
  return (
    <div className="text-view">
      {state.truncated && <div className="banner">Pokazano pierwsze 5 MB pliku.</div>}
      <pre>{state.text}</pre>
    </div>
  );
}

function Unsupported({ entry, onDownload, reason }: { entry: Entry; onDownload: (e: Entry) => void; reason: string }) {
  return (
    <div className="unsupported">
      <Icon name="file" size={64} />
      <p>{reason}</p>
      <button className="primary" onClick={() => onDownload(entry)}>
        <Icon name="download" /> Pobierz odszyfrowany plik
      </button>
    </div>
  );
}
