import { useState, type FormEvent, type ReactNode } from 'react';
import type { Vault } from '../lib/vault';
import { Icon } from './icons';
import { errorText, useT } from '../lib/i18n';

export function Modal({ title, children, onClose, className = '' }: { title: string; children: ReactNode; onClose: () => void; className?: string }) {
  return (
    <div className="modal-bg" onMouseDown={onClose}>
      <div className={'modal ' + className} onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, setError };
}

export function PromptDialog(p: {
  title: string;
  label: string;
  initial: string;
  confirm: string;
  onCancel: () => void;
  onSubmit: (v: string) => Promise<unknown>;
}) {
  const t = useT();
  const [value, setValue] = useState(p.initial);
  const { busy, error, run } = useAction();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(() => p.onSubmit(value));
  };
  return (
    <Modal title={p.title} onClose={p.onCancel}>
      <form className="stack" onSubmit={submit}>
        <label>
          {p.label}
          <input
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onFocus={(e) => {
              const dot = e.target.value.lastIndexOf('.');
              e.target.setSelectionRange(0, dot > 0 ? dot : e.target.value.length);
            }}
          />
        </label>
        {error && <p className="error">{error}</p>}
        <div className="row end">
          <button type="button" onClick={p.onCancel}>
            {t('dlg.cancel')}
          </button>
          <button className="primary" disabled={busy || !value.trim()}>
            {p.confirm}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function ConfirmDialog(p: {
  title: string;
  message: string;
  confirm: string;
  danger?: boolean;
  onCancel: () => void;
  onConfirm: () => Promise<unknown>;
}) {
  const t = useT();
  const { busy, error, run } = useAction();
  return (
    <Modal title={p.title} onClose={p.onCancel}>
      <p>{p.message}</p>
      {error && <p className="error">{error}</p>}
      <div className="row end">
        <button onClick={p.onCancel}>{t('dlg.cancel')}</button>
        <button className={p.danger ? 'danger solid' : 'primary'} autoFocus disabled={busy} onClick={() => run(p.onConfirm)}>
          {p.confirm}
        </button>
      </div>
    </Modal>
  );
}

export function MoveDialog(p: {
  vault: Vault;
  ids: string[];
  current: string | null;
  onCancel: () => void;
  onSubmit: (target: string | null) => Promise<unknown>;
}) {
  const t = useT();
  const [target, setTarget] = useState<string | null>(p.current);
  const { busy, error, run } = useAction();
  const moving = new Set(p.ids);

  const renderLevel = (parent: string | null, depth: number): ReactNode =>
    p.vault
      .children(parent)
      .filter((e) => e.type === 'folder' && !moving.has(e.id))
      .map((f) => (
        <div key={f.id}>
          <button className={'tree-item' + (target === f.id ? ' active' : '')} style={{ paddingLeft: 12 + depth * 18 }} onClick={() => setTarget(f.id)}>
            <Icon name="folder" size={16} /> {f.name}
          </button>
          {renderLevel(f.id, depth + 1)}
        </div>
      ));

  return (
    <Modal title={t('dlg.moveTitle', { n: p.ids.length })} onClose={p.onCancel}>
      <div className="tree">
        <button className={'tree-item' + (target === null ? ' active' : '')} onClick={() => setTarget(null)}>
          <Icon name="home" size={16} /> {t('nav.vault')}
        </button>
        {renderLevel(null, 1)}
      </div>
      {error && <p className="error">{error}</p>}
      <div className="row end">
        <button onClick={p.onCancel}>{t('dlg.cancel')}</button>
        <button className="primary" disabled={busy || target === p.current} onClick={() => run(() => p.onSubmit(target))}>
          {t('dlg.moveHere')}
        </button>
      </div>
    </Modal>
  );
}
