import { useEffect, useState } from 'react';
import { type Entry, type PictureRef, type Vault, kindOf } from '../lib/vault';
import { Icon } from './icons';

/** Decrypted preview image as an object URL, or null while loading / when there is none. */
export function usePicture(vault: Vault, ref: PictureRef | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!ref) return;
    let live = true;
    vault.pictureUrl(ref).then(
      (u) => live && setUrl(u),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [vault, ref?.id]);
  return url;
}

export function formatDuration(s: number): string {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** File preview with the kind icon as fallback. `size` is the icon size. */
export function Thumb({ vault, entry, size, className = '' }: { vault: Vault; entry: Entry; size: number; className?: string }) {
  const kind = kindOf(entry);
  const url = usePicture(vault, entry.thumb);
  if (!url) {
    return (
      <div className={`${className} k-${kind}`}>
        <Icon name={kind} size={size} />
        {kind === 'audio' && entry.duration ? <span className="thumb-badge">{formatDuration(entry.duration)}</span> : null}
      </div>
    );
  }
  return (
    <div className={`${className} has-thumb`}>
      <img className="thumb" src={url} alt="" draggable={false} />
      {kind === 'video' && (
        <span className="thumb-badge">
          <Icon name="play" size={11} filled />
          {entry.duration ? formatDuration(entry.duration) : null}
        </span>
      )}
    </div>
  );
}
