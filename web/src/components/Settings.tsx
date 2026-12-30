import { useState, type FormEvent } from 'react';
import type { Session } from '../lib/session';
import type { BackendConfig } from '../lib/api';
import { errorText, locale, useT, type Key } from '../lib/i18n';
import { Modal } from './Dialogs';
import { BackendFields, backendProblem, normalizeBackend } from './BackendFields';
import { AppearanceSettings } from './Appearance';

type Tab = 'info' | 'appearance' | 'password' | 'location' | 'delete';
const TABS: [Tab, Key][] = [
  ['info', 'set.tabInfo'],
  ['appearance', 'set.tabAppearance'],
  ['password', 'set.tabPassword'],
  ['location', 'set.tabLocation'],
  ['delete', 'set.tabDelete'],
];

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
  const t = useT();
  const [tab, setTab] = useState<Tab>('info');
  return (
    <Modal title={t('set.title')} onClose={onClose} className="wide">
      <div className="settings">
        <nav className="tabs vertical">
          {TABS.map(([k, l]) => (
            <button key={k} className={(tab === k ? 'on' : '') + (k === 'delete' ? ' danger' : '')} onClick={() => setTab(k)}>
              {t(l)}
            </button>
          ))}
        </nav>
        <div className="settings-body">
          {tab === 'info' && <Info session={session} />}
          {tab === 'password' && <Password session={session} onDone={onClose} />}
          {tab === 'location' && (
            <Location
              session={session}
              onDone={() => {
                onVaultChanged();
                onClose();
              }}
            />
          )}
          {tab === 'appearance' && <AppearanceSettings />}
          {tab === 'delete' && <Delete session={session} onDeleted={onDeleted} />}
        </div>
      </div>
    </Modal>
  );
}

function Info({ session }: { session: Session }) {
  const t = useT();
  const b = session.config.vault.backend;
  return (
    <dl className="info">
      <dt>{t('set.profile')}</dt>
      <dd>{session.profile.name}</dd>
      <dt>{t('set.created')}</dt>
      <dd>{new Date(session.profile.created).toLocaleString(locale())}</dd>
      <dt>{t('set.storage')}</dt>
      <dd>{t(`backend.${b.type}`)}</dd>
      <dt>{t('set.location')}</dt>
      <dd className="mono">{backendLocation(b)}</dd>
      {b.type === 'webdav' && b.username && (
        <>
          <dt>{t('set.user')}</dt>
          <dd className="mono">{b.username}</dd>
        </>
      )}
      {b.type === 'smb' && (
        <>
          <dt>{t('set.user')}</dt>
          <dd className="mono">{b.domain ? `${b.domain}\\${b.username}` : b.username}</dd>
        </>
      )}
      <dt>{t('set.vaultId')}</dt>
      <dd className="mono">{session.config.vault.id}</dd>
      <dt>{t('set.encryption')}</dt>
      <dd>{t('set.encryptionValue')}</dd>
    </dl>
  );
}

function Password({ session, onDone }: { session: Session; onDone: () => void }) {
  const t = useT();
  const [cur, setCur] = useState('');
  const [n1, setN1] = useState('');
  const [n2, setN2] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (n1.length < 8) return setMsg({ err: t('create.errPasswordLen') });
    if (n1 !== n2) return setMsg({ err: t('create.errPasswordMatch') });
    setBusy(true);
    setMsg({});
    try {
      await session.changePassword(cur, n1);
      setMsg({ ok: t('set.passwordChanged') });
      setTimeout(onDone, 1200);
    } catch (err) {
      setMsg({ err: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={submit}>
      <label>
        {t('set.currentPassword')}
        <input type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoFocus />
      </label>
      <label>
        {t('set.newPassword')}
        <input type="password" value={n1} onChange={(e) => setN1(e.target.value)} />
      </label>
      <label>
        {t('set.newPassword2')}
        <input type="password" value={n2} onChange={(e) => setN2(e.target.value)} />
      </label>
      <p className="hint">{t('set.passwordHint')}</p>
      {msg.err && <p className="error">{msg.err}</p>}
      {msg.ok && <p className="ok">{msg.ok}</p>}
      <div className="row end">
        <button className="primary" disabled={busy || !cur || !n1}>
          {busy ? t('set.changing') : t('set.changePassword')}
        </button>
      </div>
    </form>
  );
}

function Location({ session, onDone }: { session: Session; onDone: () => void }) {
  const t = useT();
  const [backend, setBackend] = useState<BackendConfig>(session.config.vault.backend);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const problem = backendProblem(backend);
    if (problem) return setErr(t(problem));
    setBusy(true);
    setErr(null);
    try {
      await session.changeLocation(normalizeBackend(backend));
      onDone();
    } catch (er) {
      setErr(errorText(er));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="stack" onSubmit={submit}>
      <p className="hint">{t('set.locationHint')}</p>
      <BackendFields value={backend} onChange={setBackend} disabled={busy} />
      {err && <p className="error">{err}</p>}
      <div className="row end">
        <button className="primary" disabled={busy}>
          {busy ? t('set.checking') : t('set.saveLocation')}
        </button>
      </div>
    </form>
  );
}

function Delete({ session, onDeleted }: { session: Session; onDeleted: () => void }) {
  const t = useT();
  const [confirm, setConfirm] = useState('');
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="stack">
      <p>{t('set.deleteText', { name: session.profile.name })}</p>
      <label>
        {t('set.deleteConfirm')}
        <input value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </label>
      {err && <p className="error">{err}</p>}
      <div className="row end">
        <button
          className="danger solid"
          disabled={confirm !== session.profile.name}
          onClick={() => session.deleteProfile().then(onDeleted, (e) => setErr(errorText(e)))}
        >
          {t('set.deleteButton')}
        </button>
      </div>
    </div>
  );
}

/** Where the vault is, as one line. */
function backendLocation(b: BackendConfig): string {
  if (b.type === 'local') return b.path;
  if (b.type === 'webdav') return b.url;
  if (b.type === 's3') return `${b.endpoint || 'Amazon S3'} · ${[b.bucket, b.prefix].filter(Boolean).join('/')}`;
  return b.address;
}
