/**
 * Auto-lock after a period without user activity (NONEKNO_IDLE_TIMEOUT on the server).
 * Activity = pointer, keyboard, wheel, touch, scroll. While something is "busy" (a video or
 * song is playing, an upload is running) the timer does not run out.
 * Time is measured with Date.now(), so a laptop that slept past the limit locks on wake.
 */
const EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;
const CHECK_MS = 1000;

export function watchIdle(timeoutMs: number, isBusy: () => boolean, onIdle: () => void): () => void {
  let last = Date.now();
  let fired = false;
  const touch = () => {
    last = Date.now();
  };
  for (const e of EVENTS) window.addEventListener(e, touch, { capture: true, passive: true });
  const timer = setInterval(() => {
    if (fired) return;
    if (isBusy()) return touch();
    if (Date.now() - last >= timeoutMs) {
      fired = true;
      onIdle();
    }
  }, CHECK_MS);
  return () => {
    clearInterval(timer);
    for (const e of EVENTS) window.removeEventListener(e, touch, { capture: true });
  };
}

/** A video or audio element is playing. */
export function mediaPlaying(): boolean {
  return [...document.querySelectorAll<HTMLMediaElement>('video, audio')].some((m) => !m.paused && !m.ended && m.readyState > 2);
}
