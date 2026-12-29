/** Page side of the decrypting service worker (see public/sw.js). */
import { randomId } from './crypto';
import { I18nError } from './i18n';

export interface StreamInfo {
  mountId: string;
  key: string;
  size: number;
  chunkSize: number;
  fileKey: string; // base64 raw key
  mime: string;
  name: string;
}

const registry = new Map<string, StreamInfo>();
let ready: Promise<void> | null = null;

export function initStreaming(): Promise<void> {
  if (ready) return ready;
  ready = (async () => {
    if (!('serviceWorker' in navigator)) throw new I18nError('err.noSW');
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data?.type === 'nk-need-key') e.ports[0]?.postMessage(registry.get(e.data.token) ?? null);
    });
    await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve) => {
        navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true });
        setTimeout(resolve, 3000);
      });
    }
    if (!navigator.serviceWorker.controller) throw new I18nError('err.swControl');
  })();
  return ready;
}

/** Register a file and return a same-origin URL that serves its plaintext. */
export function streamUrl(info: StreamInfo, opts: { download?: boolean } = {}): string {
  let token = [...registry.entries()].find(([, v]) => v.mountId === info.mountId && v.key === info.key)?.[0];
  if (!token) {
    token = randomId(16);
    registry.set(token, info);
    navigator.serviceWorker.controller?.postMessage({ type: 'nk-register', token, info });
  }
  return `/__nk/stream/${token}/${encodeURIComponent(info.name)}${opts.download ? '?dl=1' : ''}`;
}

export function clearStreams(): void {
  registry.clear();
  navigator.serviceWorker?.controller?.postMessage({ type: 'nk-clear' });
}
