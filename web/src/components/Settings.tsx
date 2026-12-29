import { useState, type FormEvent } from 'react';
import type { Session } from '../lib/session';
import type { BackendConfig } from '../lib/api';
import { Modal } from './Dialogs';
import { BackendFields } from './BackendFields';

export function Settings({
  session,
  onClose,
  onVaultChanged,
  onDeleted,
}: {
  session: Session;
  onClose: () => void;
  onVaultChanged: () => void;
  onDeleted: () => void;
}) {
  const [tab, setTab] = useState<'info' | 'password' | 'location' | 'delete'>('info');
  return (
    <Modal title="Ustawienia profilu" onClose={onClose}>
      <div className="tabs">
        {(
          [
            ['info', 'Informacje'],
            ['password', 'Hasło'],
            ['location', 'Lokalizacja sejfu'],
            ['delete', 'Usuń profil'],
          ] as const
        ).map(([k, l]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
            {l}
          </button>
        ))}
      </div>
      {tab === 'info' && <Info session={session} />}
      {tab === 'password' && <Password session={session} onDone={onClose} />}
      {tab === 'location' && <Location session={session} onDone={() => { onVaultChanged(); onClose(); }} />}
      {tab === 'delete' && <Delete session={session} onDeleted={onDeleted} />}
    </Modal>
  );
}

function Info({ session }: { session: Session }) {
  const b = session.config.vault.backend;
  return (
    <dl className="info">
      <dt>Profil</dt>
      <dd>{session.profile.name}</dd>
      <dt>Utworzony</dt>
      <dd>{new Date(session.profile.created).toLocaleString('pl-PL')}</dd>
      <dt>Magazyn</dt>
      <dd>{b.type === 'local' ? 'Folder lokalny / NAS' : b.type}</dd>
      <dt>Lokalizacja</dt>
      <dd className="mono">{b.path}</dd>
      <dt>ID sejfu</dt>
      <dd className="mono">{session.config.vault.id}</dd>
      <dt>Szyfrowanie</dt>
      <dd>AES-256-GCM (porcje po 64 KB), klucz z hasła: Argon2id (64 MB, 3 iteracje)</dd>
    </dl>
  );
}

function Password({ session, onDone }: { session: Session; onDone: () => void }) {
  const [cur, setCur] = useState('');
  const [n1, setN1] = useState('');
  const [n2, setN2] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (n1.length < 8) return setMsg({ err: 'Nowe hasło musi mieć co najmniej 8 znaków' });
    if (n1 !== n2) return setMsg({ err: 'Hasła się różnią' });
    setBusy(true);
    setMsg({});
    try {
      await session.changePassword(cur, n1);
      setMsg({ ok: 'Hasło zmienione dla profilu i sejfu.' });
      setTimeout(onDone, 1200);
    } catch (err: any) {
      setMsg({ err: String(err?.message ?? err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={submit}>
      <label>
        Obecne hasło
        <input type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoFocus />
      </label>
      <label>
        Nowe hasło
        <input type="password" value={n1} onChange={(e) => setN1(e.target.value)} />
      </label>
      <label>
        Powtórz nowe hasło
        <input type="password" value={n2} onChange={(e) => setN2(e.target.value)} />
      </label>
      <p className="hint">Zmienia się tylko opakowanie klucza sejfu. Pliki nie są szyfrowane ponownie, więc trwa to chwilę niezależnie od rozmiaru sejfu.</p>
      {msg.err && <p className="error">{msg.err}</p>}
      {msg.ok && <p className="ok">{msg.ok}</p>}
      <div className="row end">
        <button className="primary" disabled={busy || !cur || !n1}>
          {busy ? 'Zmieniam…' : 'Zmień hasło'}
        </button>
      </div>
    </form>
  );
}

function Location({ session, onDone }: { session: Session; onDone: () => void }) {
  const [backend, setBackend] = useState<BackendConfig>(session.config.vault.backend);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await session.changeLocation({ ...backend, path: backend.path.trim() });
      onDone();
    } catch (er: any) {
      setErr(String(er?.message ?? er));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="stack" onSubmit={submit}>
      <p className="hint">Użyj tego, gdy sejf został przeniesiony, np. zmieniła się ścieżka NAS albo litera dysku. Pod nową ścieżką musi być ten sam sejf.</p>
      <BackendFields value={backend} onChange={setBackend} disabled={busy} />
      {err && <p className="error">{err}</p>}
      <div className="row end">
        <button className="primary" disabled={busy}>
          {busy ? 'Sprawdzanie…' : 'Zapisz lokalizację'}
        </button>
      </div>
    </form>
  );
}

function Delete({ session, onDeleted }: { session: Session; onDeleted: () => void }) {
  const [confirm, setConfirm] = useState('');
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="stack">
      <p>
        Usuwa profil <strong>{session.profile.name}</strong> z tej aplikacji. <strong>Zaszyfrowany sejf w magazynie zostaje nienaruszony.</strong> Możesz go później podpiąć do nowego profilu, podając jego hasło.
      </p>
      <label>
        Wpisz nazwę profilu, aby potwierdzić
        <input value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </label>
      {err && <p className="error">{err}</p>}
      <div className="row end">
        <button
          className="danger solid"
          disabled={confirm !== session.profile.name}
          onClick={() => session.deleteProfile().then(onDeleted, (e) => setErr(String(e?.message ?? e)))}
        >
          Usuń profil
        </button>
      </div>
    </div>
  );
}
