import { BRAND } from '../lib/brand';
import { useEffect, useState, type FormEvent } from 'react';
import * as api from '../lib/api';
import { Session } from '../lib/session';
import { errorText, t as tr, useT, type Key } from '../lib/i18n';
import { BackendFields, backendProblem, normalizeBackend } from './BackendFields';
import { LanguagePicker } from './LanguagePicker';
import { ModeToggle } from './Appearance';

export function Login({ onUnlocked }: { onUnlocked: (s: Session) => void }) {
  const t = useT();
  const [profiles, setProfiles] = useState<api.ProfileSummary[] | null>(null);
  const [mode, setMode] = useState<'pick' | 'create'>('pick');
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(() => {
    const m = sessionStorage.getItem('nk-msg');
    sessionStorage.removeItem('nk-msg');
    return m ? tr(m as Key) : null;
  });

  useEffect(() => {
    api.listProfiles().then(
      (p) => {
        setProfiles(p);
        if (p.length === 0) setMode('create');
        if (p.length === 1) setSelected(p[0].id);
      },
      (e) => setError(errorText(e)),
    );
  }, []);

  return (
    <div className="center">
      <div className="card login">
        <div className="login-top">
          <div className="brand">
            <h1 className="wordmark">{BRAND}</h1>
            <p className="tagline">{t('app.tagline')}</p>
          </div>
          <div className="tools">
            <ModeToggle />
            <LanguagePicker compact />
          </div>
        </div>
        {error && <p className="error">{error}</p>}
        {profiles === null ? (
          <p className="muted">{t('login.loading')}</p>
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
              {t('login.newProfile')}
            </button>
          </>
        ) : (
          <Create onUnlocked={onUnlocked} onError={setError} onCancel={profiles.length ? () => setMode('pick') : undefined} />
        )}
      </div>
    </div>
  );
}

function Unlock({ profileId, onUnlocked, onError }: { profileId: string; onUnlocked: (s: Session) => void; onError: (e: string | null) => void }) {
  const t = useT();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    onError(null);
    try {
      onUnlocked(await Session.unlock(profileId, password));
    } catch (err) {
      onError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <input type="password" placeholder={t('login.password')} autoFocus value={password} onChange={(e) => setPassword(e.target.value)} disabled={busy} />
      <button className="primary" disabled={busy || !password}>
        {busy ? t('login.unlocking') : t('login.unlock')}
      </button>
    </form>
  );
}

function Create({ onUnlocked, onError, onCancel }: { onUnlocked: (s: Session) => void; onError: (e: string | null) => void; onCancel?: () => void }) {
  const t = useT();
  const [name, setName] = useState(() => tr('create.defaultName'));
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [backend, setBackend] = useState<api.BackendConfig>({ type: 'local', path: '' });
  const [vaultPassword, setVaultPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const problem: Key | null =
    !name.trim() ? 'create.errName'
    : password.length < 8 ? 'create.errPasswordLen'
    : password !== password2 ? 'create.errPasswordMatch'
    : backendProblem(backend);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (problem) return onError(t(problem));
    setBusy(true);
    onError(null);
    try {
      onUnlocked(
        await Session.create({
          name,
          password,
          backend: normalizeBackend(backend),
          vaultPassword: vaultPassword || undefined,
        }),
      );
    } catch (err) {
      onError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <h3>{t('create.title')}</h3>
      <label>
        {t('create.name')}
        <input value={name} onChange={(e) => setName(e.target.value)} autoFocus disabled={busy} />
      </label>
      <label>
        {t('create.password')}
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} disabled={busy} />
      </label>
      <label>
        {t('create.password2')}
        <input type="password" value={password2} onChange={(e) => setPassword2(e.target.value)} disabled={busy} />
      </label>
      <p className="hint">{t('create.passwordHint')}</p>
      <BackendFields value={backend} onChange={setBackend} disabled={busy} />
      <details>
        <summary>{t('create.existingOther')}</summary>
        <label>
          {t('create.existingPassword')}
          <input type="password" value={vaultPassword} onChange={(e) => setVaultPassword(e.target.value)} disabled={busy} />
        </label>
        <p className="hint">{t('create.existingHint')}</p>
      </details>
      <button className="primary" disabled={busy}>
        {busy ? t('create.submitting') : t('create.submit')}
      </button>
      {onCancel && (
        <button type="button" className="link" onClick={onCancel} disabled={busy}>
          {t('login.back')}
        </button>
      )}
    </form>
  );
}
