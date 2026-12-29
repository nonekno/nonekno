import { useEffect, useState, type FormEvent } from 'react';
import * as api from '../lib/api';
import { Session } from '../lib/session';
import { Icon } from './icons';
import { BackendFields } from './BackendFields';

export function Login({ onUnlocked }: { onUnlocked: (s: Session) => void }) {
  const [profiles, setProfiles] = useState<api.ProfileSummary[] | null>(null);
  const [mode, setMode] = useState<'pick' | 'create'>('pick');
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(() => {
    const m = sessionStorage.getItem('nk-msg');
    sessionStorage.removeItem('nk-msg');
    return m;
  });

  useEffect(() => {
    api.listProfiles().then(
      (p) => {
        setProfiles(p);
        if (p.length === 0) setMode('create');
        if (p.length === 1) setSelected(p[0].id);
      },
      (e) => setError(String(e.message ?? e)),
    );
  }, []);

  return (
    <div className="center">
      <div className="card login">
        <div className="brand">
          <Icon name="lock" size={28} />
          <div>
            <h1>nonekno</h1>
            <p className="muted">Zaszyfrowany sejf na Twoje pliki</p>
          </div>
        </div>
        {error && <p className="error">{error}</p>}
        {profiles === null ? (
          <p className="muted">Wczytywanie…</p>
        ) : mode === 'pick' ? (
          <>
            <div className="profiles">
              {profiles.map((p) => (
                <button
                  key={p.id}
                  className={'profile' + (selected === p.id ? ' active' : '')}
                  onClick={() => {
                    setSelected(p.id);
                    setError(null);
                  }}
                >
                  <span className="avatar">{p.name.slice(0, 1).toUpperCase()}</span>
                  {p.name}
                </button>
              ))}
            </div>
            {selected && <Unlock key={selected} profileId={selected} onUnlocked={onUnlocked} onError={setError} />}
            <button className="link" onClick={() => setMode('create')}>
              + Nowy profil
            </button>
          </>
        ) : (
          <Create
            onUnlocked={onUnlocked}
            onError={setError}
            onCancel={profiles.length ? () => setMode('pick') : undefined}
          />
        )}
      </div>
    </div>
  );
}

function Unlock({ profileId, onUnlocked, onError }: { profileId: string; onUnlocked: (s: Session) => void; onError: (e: string | null) => void }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    onError(null);
    try {
      onUnlocked(await Session.unlock(profileId, password));
    } catch (err: any) {
      onError(String(err?.message ?? err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <input type="password" placeholder="Hasło" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} disabled={busy} />
      <button className="primary" disabled={busy || !password}>
        {busy ? 'Odszyfrowywanie…' : 'Odblokuj'}
      </button>
    </form>
  );
}

function Create({ onUnlocked, onError, onCancel }: { onUnlocked: (s: Session) => void; onError: (e: string | null) => void; onCancel?: () => void }) {
  const [name, setName] = useState('Default');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [backend, setBackend] = useState<api.BackendConfig>({ type: 'local', path: '' });
  const [vaultPassword, setVaultPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const problem =
    !name.trim() ? 'Podaj nazwę profilu'
    : password.length < 8 ? 'Hasło musi mieć co najmniej 8 znaków'
    : password !== password2 ? 'Hasła się różnią'
    : !backend.path.trim() ? 'Wskaż folder sejfu'
    : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (problem) return onError(problem);
    setBusy(true);
    onError(null);
    try {
      onUnlocked(
        await Session.create({
          name,
          password,
          backend: { ...backend, path: backend.path.trim() },
          vaultPassword: vaultPassword || undefined,
        }),
      );
    } catch (err: any) {
      onError(String(err?.message ?? err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <h3>Nowy profil</h3>
      <label>
        Nazwa profilu
        <input value={name} onChange={(e) => setName(e.target.value)} autoFocus disabled={busy} />
      </label>
      <label>
        Hasło
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} disabled={busy} />
      </label>
      <label>
        Powtórz hasło
        <input type="password" value={password2} onChange={(e) => setPassword2(e.target.value)} disabled={busy} />
      </label>
      <p className="hint">Hasła nie da się odzyskać. Bez niego zawartości sejfu nie odszyfruje nikt, także Ty.</p>
      <BackendFields value={backend} onChange={setBackend} disabled={busy} />
      <details>
        <summary>Podpinam istniejący sejf z innym hasłem</summary>
        <label>
          Obecne hasło sejfu
          <input type="password" value={vaultPassword} onChange={(e) => setVaultPassword(e.target.value)} disabled={busy} />
        </label>
        <p className="hint">Sejf zostanie przełączony na hasło tego profilu.</p>
      </details>
      <button className="primary" disabled={busy}>
        {busy ? 'Tworzenie sejfu…' : 'Utwórz profil'}
      </button>
      {onCancel && (
        <button type="button" className="link" onClick={onCancel} disabled={busy}>
          ← Wróć do listy profili
        </button>
      )}
    </form>
  );
}
