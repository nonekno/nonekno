import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import type { Entry, Vault } from '../lib/vault';
import { useT } from '../lib/i18n';
import { Icon } from './icons';
import { formatDuration, usePicture } from './Thumb';

const SKIP = 10; // s, click on the left / right part and J / L
const ARROW_SKIP = 5; // s, arrow keys
const SIDE = 0.3; // fraction of the width that counts as "left" / "right"
const IDLE_MS = 2500;

/**
 * Video player with YouTube-style controls:
 * - hovering the timeline shows the frame at that time (from the encrypted storyboard),
 * - clicking the left / right part of the picture skips back / forward, the middle plays / pauses,
 *   double-clicking the middle toggles fullscreen,
 * - keys: Space/K play, ←/→ 5 s, J/L 10 s, ↑/↓ volume, M mute, F fullscreen.
 */
export function VideoPlayer({ vault, entry, src, onError }: { vault: Vault; entry: Entry; src: string; onError: () => void }) {
  const t = useT();
  const wrap = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(entry.duration ?? 0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(() => Number(localStorage.getItem('nk-volume') ?? 1));
  const [muted, setMuted] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [idle, setIdle] = useState(false);
  const [hover, setHover] = useState<{ x: number; t: number } | null>(null);
  const [flash, setFlash] = useState<{ side: 'left' | 'right'; amount: number; n: number } | null>(null);
  const dragging = useRef(false);
  const idleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flashTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const sb = entry.storyboard;
  const sbUrl = usePicture(vault, sb);

  const len = () => {
    const d = video.current?.duration;
    return d && Number.isFinite(d) ? d : duration;
  };

  const seekTo = useCallback((s: number) => {
    const v = video.current;
    if (!v) return;
    const d = Number.isFinite(v.duration) ? v.duration : duration || Infinity;
    v.currentTime = Math.max(0, Math.min(d, s));
    setTime(v.currentTime);
  }, [duration]);

  const skip = useCallback(
    (by: number, show = true) => {
      const v = video.current;
      if (!v) return;
      seekTo(v.currentTime + by);
      if (!show) return;
      const side = by < 0 ? 'left' : 'right';
      // Repeated clicks add up, like on YouTube: "20 s", "30 s"...
      setFlash((f) => ({ side, amount: f && f.side === side ? f.amount + Math.abs(by) : Math.abs(by), n: (f?.n ?? 0) + 1 }));
      clearTimeout(flashTimer.current);
      flashTimer.current = setTimeout(() => setFlash(null), 700);
    },
    [seekTo],
  );

  const toggle = useCallback(() => {
    const v = video.current;
    if (!v) return;
    if (v.paused || v.ended) void v.play().catch(() => {});
    else v.pause();
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void wrap.current?.requestFullscreen().catch(() => {});
  }, []);

  const wake = useCallback(() => {
    setIdle(false);
    clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => {
      if (!video.current?.paused && !dragging.current) setIdle(true);
    }, IDLE_MS);
  }, []);

  useEffect(() => {
    const v = video.current;
    if (v) {
      v.volume = volume;
      v.muted = muted;
    }
    localStorage.setItem('nk-volume', String(volume));
  }, [volume, muted]);

  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement === wrap.current);
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      document.removeEventListener('fullscreenchange', onFs);
      clearTimeout(idleTimer.current);
      clearTimeout(flashTimer.current);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      const v = video.current;
      if (!v) return;
      let handled = true;
      if (k === ' ' || k === 'k') toggle();
      else if (k === 'arrowleft') skip(-ARROW_SKIP);
      else if (k === 'arrowright') skip(ARROW_SKIP);
      else if (k === 'j') skip(-SKIP);
      else if (k === 'l') skip(SKIP);
      else if (k === 'arrowup') setVolume((x) => Math.min(1, Math.round((x + 0.1) * 10) / 10));
      else if (k === 'arrowdown') setVolume((x) => Math.max(0, Math.round((x - 0.1) * 10) / 10));
      else if (k === 'm') setMuted((m) => !m);
      else if (k === 'f') toggleFullscreen();
      else if (k === 'home') seekTo(0);
      else if (k === 'end') seekTo(len());
      else handled = false;
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
        wake();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [toggle, skip, toggleFullscreen, seekTo, wake]);

  // Picture: left / middle / right.
  const onPictureClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.detail > 1) return; // second click of a double click
    const r = e.currentTarget.getBoundingClientRect();
    const f = (e.clientX - r.left) / r.width;
    if (f < SIDE) skip(-SKIP);
    else if (f > 1 - SIDE) skip(SKIP);
    else toggle();
  };
  const onPictureDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const f = (e.clientX - r.left) / r.width;
    if (f < SIDE) skip(-SKIP);
    else if (f > 1 - SIDE) skip(SKIP);
    else {
      toggle(); // undo the single click's play/pause
      toggleFullscreen();
    }
  };

  // Timeline: hover preview, click / drag to seek.
  const timeAt = (clientX: number) => {
    const r = bar.current!.getBoundingClientRect();
    const f = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    return { x: f * r.width, t: f * len() };
  };
  const onBarMove = (e: RPointerEvent<HTMLDivElement>) => {
    const h = timeAt(e.clientX);
    setHover(h);
    if (dragging.current) seekTo(h.t);
  };
  const onBarDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragging.current = true;
    seekTo(timeAt(e.clientX).t);
  };
  const onBarUp = (e: RPointerEvent<HTMLDivElement>) => {
    dragging.current = false;
    e.currentTarget.releasePointerCapture(e.pointerId);
  };

  const d = len();
  const pct = (s: number) => (d ? `${Math.min(100, (s / d) * 100)}%` : '0%');

  let preview: React.ReactNode = null;
  if (hover && bar.current) {
    const barW = bar.current.clientWidth;
    const frame = sb && sbUrl ? Math.min(sb.count - 1, Math.max(0, Math.round(hover.t / sb.interval))) : -1;
    const pw = frame >= 0 ? sb!.fw : 64;
    const left = Math.max(0, Math.min(barW - pw, hover.x - pw / 2));
    preview = (
      <div className="pv" style={{ left }}>
        {frame >= 0 && (
          <div
            className="pv-frame"
            style={{
              width: sb!.fw,
              height: sb!.fh,
              backgroundImage: `url(${sbUrl})`,
              backgroundSize: `${sb!.w}px ${sb!.h}px`,
              backgroundPosition: `-${(frame % sb!.cols) * sb!.fw}px -${Math.floor(frame / sb!.cols) * sb!.fh}px`,
            }}
          />
        )}
        <div className="pv-time">{formatDuration(hover.t)}</div>
      </div>
    );
  }

  return (
    <div
      ref={wrap}
      className={'player' + (idle ? ' idle' : '') + (fullscreen ? ' fs' : '')}
      onMouseMove={wake}
      onMouseLeave={() => playing && setIdle(true)}
    >
      <video
        ref={video}
        src={src}
        autoPlay
        playsInline
        onPlay={() => {
          setPlaying(true);
          wake();
        }}
        onPause={() => {
          setPlaying(false);
          setIdle(false);
        }}
        onTimeUpdate={(e) => !dragging.current && setTime(e.currentTarget.currentTime)}
        onDurationChange={(e) => Number.isFinite(e.currentTarget.duration) && setDuration(e.currentTarget.duration)}
        onProgress={(e) => {
          const b = e.currentTarget.buffered;
          if (b.length) setBuffered(b.end(b.length - 1));
        }}
        onVolumeChange={(e) => setMuted(e.currentTarget.muted)}
        onError={onError}
      />
      <div className="player-hit" onClick={onPictureClick} onDoubleClick={onPictureDoubleClick} />
      {flash && (
        <div key={flash.n} className={'skip-flash ' + flash.side}>
          <Icon name={flash.side === 'left' ? 'rewind' : 'forward'} size={26} filled />
          <span>{t('player.seconds', { n: flash.amount })}</span>
        </div>
      )}
      {!playing && (
        <div className="big-play">
          <Icon name="play" size={40} filled />
        </div>
      )}
      <div className="controls" onClick={(e) => e.stopPropagation()}>
        <div
          ref={bar}
          className="pbar"
          onPointerMove={onBarMove}
          onPointerLeave={() => !dragging.current && setHover(null)}
          onPointerDown={onBarDown}
          onPointerUp={onBarUp}
          role="slider"
          aria-label={t('player.seek')}
          aria-valuemin={0}
          aria-valuemax={Math.round(d)}
          aria-valuenow={Math.round(time)}
        >
          <div className="pbar-track">
            <div className="pbar-buf" style={{ width: pct(buffered) }} />
            <div className="pbar-fill" style={{ width: pct(time) }} />
            {hover && <div className="pbar-hover" style={{ width: pct(hover.t) }} />}
          </div>
          <div className="pbar-knob" style={{ left: pct(time) }} />
          {preview}
        </div>
        <div className="ctl-row">
          <button className="icon-btn" onClick={toggle} title={t(playing ? 'player.pause' : 'player.play')}>
            <Icon name={playing ? 'pause' : 'play'} size={20} filled={!playing} />
          </button>
          <button className="icon-btn" onClick={() => skip(-SKIP)} title={t('player.back', { n: SKIP })}>
            <Icon name="rewind" size={20} filled />
          </button>
          <button className="icon-btn" onClick={() => skip(SKIP)} title={t('player.forward', { n: SKIP })}>
            <Icon name="forward" size={20} filled />
          </button>
          <span className="ctl-time">
            {formatDuration(time)} / {d ? formatDuration(d) : '–:––'}
          </span>
          <div className="spacer" />
          <button className="icon-btn" onClick={() => setMuted((m) => !m)} title={t(muted ? 'player.unmute' : 'player.mute')}>
            <Icon name={muted || volume === 0 ? 'mute' : 'volume'} size={20} />
          </button>
          <input
            className="vol"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={muted ? 0 : volume}
            aria-label={t('player.volume')}
            onChange={(e) => {
              setVolume(Number(e.target.value));
              setMuted(false);
            }}
          />
          <button className="icon-btn" onClick={toggleFullscreen} title={t(fullscreen ? 'player.exitFullscreen' : 'player.fullscreen')}>
            <Icon name={fullscreen ? 'exitFullscreen' : 'fullscreen'} size={20} />
          </button>
        </div>
      </div>
    </div>
  );
}
