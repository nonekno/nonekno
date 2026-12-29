import { useEffect, useState } from 'react';
import { Login } from './components/Login';
import { Browser } from './components/Browser';
import { Session } from './lib/session';
import { initStreaming } from './lib/stream';
import { errorText, useT, type Key } from './lib/i18n';
import { serverInfo } from './lib/api';
import { mediaPlaying, watchIdle } from './lib/idle';

export function App() {
  const t = useT();
  const [session, setSession] = useState<Session | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!window.isSecureContext || !crypto?.subtle) {
      setFatal(t('app.insecure'));
      return;
    }
    initStreaming().then(() => setReady(true), (e) => setFatal(errorText(e)));
  }, []);

  useEffect(() => {
    if (session) session.onExpired = () => logout('app.sessionExpired');
  }, [session]);

  // Auto-lock after NONEKNO_IDLE_TIMEOUT minutes without activity (-1 = never).
  useEffect(() => {
    if (!session) return;
    let stop: (() => void) | undefined;
    let live = true;
    serverInfo().then(
      ({ idleTimeoutMinutes: m }) => {
        if (!live || !(m > 0)) return;
        stop = watchIdle(
          m * 60_000,
          () => mediaPlaying() || session.vault.activeUploads > 0,
          () => logout('app.idleLocked'),
        );
      },
      () => {},
    );
    return () => {
      live = false;
      stop?.();
    };
  }, [session]);

  async function logout(msg?: Key) {
    await session?.close();
    if (msg) sessionStorage.setItem('nk-msg', msg);
    // A full reload is the surest way to drop every key and decrypted byte from memory.
    location.reload();
  }

  if (fatal) {
    return (
      <div className="center">
        <div className="card">
          <h2>{t('app.cannotStart')}</h2>
          <p className="error">{fatal}</p>
        </div>
      </div>
    );
  }
  if (!ready) return <div className="center muted">{t('app.starting')}</div>;
  if (!session) return <Login onUnlocked={setSession} />;
  return <Browser session={session} onLogout={() => logout()} />;
}
