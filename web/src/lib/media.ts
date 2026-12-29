/**
 * Preview generation, done in the browser on plaintext that never leaves it:
 * a small thumbnail for images and videos, and for videos a "storyboard" —
 * one sprite sheet of evenly spaced frames used for the timeline hover preview.
 * The results are encrypted like any other object before they are stored.
 */

export const THUMB_MAX = 320; // px, longest side
const SB_FRAME = 160; // px, longest side of one storyboard frame
const SB_MAX_FRAMES = 100;
const SB_MIN_INTERVAL = 2; // s
const SB_COLS = 10;
const SEEK_TIMEOUT = 15_000;

export interface Picture {
  data: Uint8Array<ArrayBuffer>;
  mime: string;
  w: number;
  h: number;
}

export interface Storyboard extends Picture {
  cols: number;
  rows: number;
  count: number;
  /** Seconds between frames; frame i shows time i * interval. */
  interval: number;
  fw: number;
  fh: number;
}

export interface VideoPreviews {
  thumb: Picture;
  storyboard: Storyboard | null;
  duration: number;
}

function fit(w: number, h: number, max: number): [number, number] {
  const s = Math.min(1, max / Math.max(w, h));
  return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))];
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { alpha: false })!;
  ctx.imageSmoothingQuality = 'high';
  return [c, ctx];
}

async function encode(c: HTMLCanvasElement, quality: number): Promise<{ data: Uint8Array<ArrayBuffer>; mime: string }> {
  for (const type of ['image/webp', 'image/jpeg']) {
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, type, quality));
    if (blob && blob.type === type) return { data: new Uint8Array(await blob.arrayBuffer()), mime: type };
  }
  throw new Error('Cannot encode image');
}

export async function imageThumb(src: Blob): Promise<Picture> {
  const bmp = await createImageBitmap(src);
  try {
    const [w, h] = fit(bmp.width, bmp.height, THUMB_MAX);
    const [c, ctx] = canvas(w, h);
    ctx.fillStyle = '#fff'; // transparent PNGs: avoid black
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    return { ...(await encode(c, 0.8)), w, h };
  } finally {
    bmp.close();
  }
}

function once(el: HTMLMediaElement, ok: string, ms = SEEK_TIMEOUT): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (fn: () => void) => {
      clearTimeout(timer);
      el.removeEventListener(ok, onOk);
      el.removeEventListener('error', onErr);
      fn();
    };
    const onOk = () => done(resolve);
    const onErr = () => done(() => reject(new Error('Cannot decode video')));
    const timer = setTimeout(() => done(() => reject(new Error('Video timeout'))), ms);
    el.addEventListener(ok, onOk);
    el.addEventListener('error', onErr);
  });
}

async function seek(v: HTMLVideoElement, t: number): Promise<void> {
  if (Math.abs(v.currentTime - t) < 0.001 && v.readyState >= 2) return;
  const p = once(v, 'seeked');
  v.currentTime = t;
  await p;
}

/** Duration of an audio file in seconds (from its metadata; no decoding of the whole file). */
export async function mediaDuration(url: string): Promise<number> {
  const a = document.createElement('audio');
  a.preload = 'metadata';
  a.muted = true;
  try {
    const meta = once(a, 'loadedmetadata');
    a.src = url;
    await meta;
    let d = a.duration;
    if (!Number.isFinite(d)) {
      // No duration in the header (some MP3/WebM/Ogg): seeking far makes the browser find it.
      const p = once(a, 'durationchange');
      a.currentTime = 1e101;
      await p.catch(() => {});
      d = a.duration;
    }
    if (!Number.isFinite(d) || d <= 0) throw new Error('Unknown duration');
    return d;
  } finally {
    a.removeAttribute('src');
    a.load();
  }
}

/** Thumbnail + storyboard from a video URL (blob: of the local file, or the decrypting stream). */
export async function videoPreviews(url: string, signal?: AbortSignal): Promise<VideoPreviews> {
  const v = document.createElement('video');
  v.muted = true;
  v.preload = 'auto';
  v.playsInline = true;
  const abort = () => v.removeAttribute('src');
  signal?.addEventListener('abort', abort);
  try {
    const meta = once(v, 'loadeddata');
    v.src = url;
    await meta;
    let duration = v.duration;
    if (!Number.isFinite(duration)) {
      // Files without a duration in the header (e.g. MediaRecorder WebM): seeking far makes the browser find it.
      const p = once(v, 'durationchange');
      v.currentTime = 1e101;
      await p.catch(() => {});
      duration = v.duration;
    }
    if (!Number.isFinite(duration) || duration <= 0) duration = 0;
    const vw = v.videoWidth;
    const vh = v.videoHeight;
    if (!vw || !vh) throw new Error('No video track');

    // Thumbnail: a frame ~10% in, which skips black intros (at most 30 s in).
    signal?.throwIfAborted();
    await seek(v, Math.min(duration * 0.1, 30));
    const [tw, th] = fit(vw, vh, THUMB_MAX);
    const [tc, tctx] = canvas(tw, th);
    tctx.drawImage(v, 0, 0, tw, th);
    const thumb = { ...(await encode(tc, 0.8)), w: tw, h: th };

    let storyboard: Storyboard | null = null;
    if (duration >= SB_MIN_INTERVAL * 2) {
      const interval = Math.max(SB_MIN_INTERVAL, duration / SB_MAX_FRAMES);
      const count = Math.min(SB_MAX_FRAMES, Math.floor(duration / interval) + 1);
      const cols = Math.min(SB_COLS, count);
      const rows = Math.ceil(count / cols);
      const [fw, fh] = fit(vw, vh, SB_FRAME);
      const [sc, sctx] = canvas(cols * fw, rows * fh);
      sctx.fillStyle = '#000';
      sctx.fillRect(0, 0, sc.width, sc.height);
      for (let i = 0; i < count; i++) {
        signal?.throwIfAborted();
        // Never seek exactly to the end: some decoders have no frame there.
        await seek(v, Math.min(i * interval, Math.max(0, duration - 0.1)));
        sctx.drawImage(v, (i % cols) * fw, Math.floor(i / cols) * fh, fw, fh);
      }
      storyboard = { ...(await encode(sc, 0.7)), w: sc.width, h: sc.height, cols, rows, count, interval, fw, fh };
    }
    return { thumb, storyboard, duration };
  } finally {
    signal?.removeEventListener('abort', abort);
    v.removeAttribute('src');
    v.load(); // release the decoder and the connection
  }
}
