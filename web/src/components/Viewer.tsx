import { useEffect, useState } from 'react';
import { type Entry, type Vault, kindOf } from '../lib/vault';
import { formatBytes } from '../lib/format';
import { Icon } from './icons';
import { errorText, useT } from '../lib/i18n';
import { VideoPlayer } from './VideoPlayer';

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
  const t = useT();
  const idx = siblings.findIndex((s) => s.id === entry.id);
  const prev = idx > 0 ? siblings[idx - 1] : null;
  const next = idx >= 0 && idx < siblings.length - 1 ? siblings[idx + 1] : null;
  const kind = kindOf(entry);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      // In a video the arrows seek (handled by the player); Escape in fullscreen only leaves fullscreen.
      if (kind === 'video' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;
      if (e.key === 'Escape' && document.fullscreenElement) return;
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && prev) onNavigate(prev.id);
      else if (e.key === 'ArrowRight' && next) onNavigate(next.id);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [prev, next, onClose, onNavigate, kind]);

  return (
    <div className="viewer" onClick={onClose}>
      <div className="viewer-bar" onClick={(e) => e.stopPropagation()}>
        <span className={'k-' + kind}>
          <Icon name={kind} />
        </span>
        <strong className="viewer-title">{entry.name}</strong>
        <span className="muted hide-narrow">
          {formatBytes(entry.size ?? 0)}
          {siblings.length > 1 && idx >= 0 && ` · ${idx + 1}/${siblings.length}`}
        </span>
        <div className="spacer" />
        {siblings.length > 1 && (
          <>
            <button disabled={!prev} onClick={() => prev && onNavigate(prev.id)} title={t('viewer.prev')}>
              <Icon name="left" />
            </button>
            <button disabled={!next} onClick={() => next && onNavigate(next.id)} title={t('viewer.next')}>
              <Icon name="right" />
            </button>
          </>
        )}
        <button onClick={() => onDownload(entry)} title={t('viewer.download')}>
          <Icon name="download" /> <span className="hide-narrow">{t('viewer.download')}</span>
        </button>
        <button className="icon-btn" onClick={onClose} title={t('viewer.close')}>
          <Icon name="close" />
        </button>
      </div>
      <div className="viewer-body" onClick={(e) => e.stopPropagation()}>
        <Content key={entry.id} vault={vault} entry={entry} onDownload={onDownload} />
      </div>
    </div>
  );
}

function Content({ vault, entry, onDownload }: { vault: Vault; entry: Entry; onDownload: (e: Entry) => void }) {
  const t = useT();
  const kind = kindOf(entry);
  const url = vault.url(entry);
  const [failed, setFailed] = useState(false);

  if (failed) return <Unsupported entry={entry} onDownload={onDownload} reason={t('viewer.cannotPlay')} />;

  switch (kind) {
    case 'image':
      return <img className="media" src={url} alt={entry.name} onError={() => setFailed(true)} />;
    case 'video':
      return <VideoPlayer vault={vault} entry={entry} src={url} onError={() => setFailed(true)} />;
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
      return <Unsupported entry={entry} onDownload={onDownload} reason={t('viewer.noPreview')} />;
  }
}

function TextView({ vault, entry }: { vault: Vault; entry: Entry }) {
  const t = useT();
  const [state, setState] = useState<{ text: string; truncated: boolean } | { error: string } | null>(null);
  useEffect(() => {
    vault.readText(entry).then(setState, (e) => setState({ error: errorText(e) }));
  }, [vault, entry]);
  if (!state) return <div className="muted">{t('viewer.decrypting')}</div>;
  if ('error' in state) return <div className="error">{state.error}</div>;
  return (
    <div className="text-view">
      {state.truncated && <div className="banner">{t('viewer.truncated')}</div>}
      <pre>{state.text}</pre>
    </div>
  );
}

function Unsupported({ entry, onDownload, reason }: { entry: Entry; onDownload: (e: Entry) => void; reason: string }) {
  const t = useT();
  return (
    <div className="unsupported">
      <Icon name="file" size={64} />
      <p>{reason}</p>
      <button className="primary" onClick={() => onDownload(entry)}>
        <Icon name="download" /> {t('viewer.downloadDecrypted')}
      </button>
    </div>
  );
}
