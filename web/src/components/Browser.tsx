import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import type { Session } from '../lib/session';
import { type Entry, kindOf } from '../lib/vault';
import { Icon } from './icons';
import { Viewer } from './Viewer';
import { ConfirmDialog, MoveDialog, PromptDialog } from './Dialogs';
import { Settings } from './Settings';
import { Sidebar } from './Sidebar';
import { UploadPanel, useUploads, type PendingFile } from './Uploads';
import { formatBytes, formatDate, plural } from '../lib/format';

type Dialog =
  | { k: 'mkdir' }
  | { k: 'rename'; entry: Entry }
  | { k: 'move'; ids: string[] }
  | { k: 'delete'; ids: string[] }
  | { k: 'settings' }
  | null;

const DRAG_TYPE = 'application/x-nonekno-ids';

export function Browser({ session, onLogout }: { session: Session; onLogout: () => void }) {
  const [vault, setVault] = useState(session.vault);
  useSyncExternalStore(
    useCallback((cb) => vault.subscribe(cb), [vault]),
    () => vault.version,
  );
  const [folder, setFolder] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [view, setView] = useState<'grid' | 'list'>(() => (localStorage.getItem('nk-view') as 'grid' | 'list') || 'grid');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null | undefined>(undefined);
  const fileInput = useRef<HTMLInputElement>(null);
  const dirInput = useRef<HTMLInputElement>(null);
  const uploads = useUploads(vault);

  // If the current folder disappears (deleted elsewhere), go to root.
  if (folder && !vault.get(folder)) setFolder(null);

  const items = vault.children(folder);
  const crumbs = vault.pathOf(folder);
  const files = useMemo(() => items.filter((e) => e.type === 'file'), [items]);
  const stats = vault.stats();

  useEffect(() => localStorage.setItem('nk-view', view), [view]);
  function go(id: string | null) {
    setFolder(id);
    setSelected(new Set());
    setAnchor(null);
  }

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e: any) {
      setError(String(e?.message ?? e));
    }
  };

  function open(e: Entry) {
    if (e.type === 'folder') go(e.id);
    else setViewing(e.id);
  }

  function download(e: Entry) {
    // Navigating a hidden iframe to the service-worker URL streams the decrypted file
    // straight into the browser's download manager (works for multi-GB files).
    const f = document.createElement('iframe');
    f.style.display = 'none';
    f.src = vault.url(e, { download: true });
    document.body.appendChild(f);
    setTimeout(() => f.remove(), 60_000);
  }

  function clickItem(ev: MouseEvent, e: Entry) {
    ev.stopPropagation();
    if (ev.shiftKey && anchor) {
      const a = items.findIndex((x) => x.id === anchor);
      const b = items.findIndex((x) => x.id === e.id);
      const [lo, hi] = a < b ? [a, b] : [b, a];
      setSelected(new Set(items.slice(lo, hi + 1).map((x) => x.id)));
      return;
    }
    if (ev.ctrlKey || ev.metaKey) {
      const s = new Set(selected);
      if (s.has(e.id)) s.delete(e.id);
      else s.add(e.id);
      setSelected(s);
    } else if (selected.size === 1 && selected.has(e.id)) {
      if (ev.detail > 1) return; // second click of a double-click opens, does not toggle
      setSelected(new Set());
      return;
    } else setSelected(new Set([e.id]));
    setAnchor(e.id);
  }

  function onKey(ev: KeyboardEvent) {
    if (dialog || viewing) return;
    const sel = [...selected];
    if (ev.key === 'Delete' && sel.length) setDialog({ k: 'delete', ids: sel });
    else if (ev.key === 'F2' && sel.length === 1) setDialog({ k: 'rename', entry: vault.get(sel[0])! });
    else if (ev.key === 'Enter' && sel.length === 1) open(vault.get(sel[0])!);
    else if (ev.key === 'Backspace' && folder) go(vault.get(folder)?.parent ?? null);
    else if (ev.key === 'a' && (ev.ctrlKey || ev.metaKey)) {
      ev.preventDefault();
      setSelected(new Set(items.map((x) => x.id)));
    } else if (ev.key === 'Escape') setSelected(new Set());
  }

  // --- drag & drop: OS files -> upload; own items -> move -------------------------
  function dragOver(ev: DragEvent, target: string | null) {
    const types = ev.dataTransfer.types;
    if (!types.includes('Files') && !types.includes(DRAG_TYPE)) return;
    ev.preventDefault();
    ev.stopPropagation();
    ev.dataTransfer.dropEffect = types.includes(DRAG_TYPE) ? 'move' : 'copy';
    setDropTarget(target);
  }

  async function drop(ev: DragEvent, target: string | null) {
    ev.preventDefault();
    ev.stopPropagation();
    setDropTarget(undefined);
    const own = ev.dataTransfer.getData(DRAG_TYPE);
    if (own) {
      const ids = (JSON.parse(own) as string[]).filter((id) => id !== target);
      if (ids.length) await run(() => vault.move(ids, target));
      return;
    }
    const pending = await filesFromDrop(ev.dataTransfer);
    if (pending.length) uploads.enqueue(pending, target);
  }

  function dragStart(ev: DragEvent, e: Entry) {
    const ids = selected.has(e.id) ? [...selected] : [e.id];
    if (!selected.has(e.id)) setSelected(new Set([e.id]));
    ev.dataTransfer.setData(DRAG_TYPE, JSON.stringify(ids));
    ev.dataTransfer.effectAllowed = 'move';
  }

  const sel = [...selected].map((id) => vault.get(id)).filter(Boolean) as Entry[];

  return (
    <div className={'app' + (sel.length ? ' has-sidebar' : '')} tabIndex={0} onKeyDown={onKey}>
      <header className="topbar">
        <div className="brand small">
          <Icon name="lock" size={20} />
          <strong>nonekno</strong>
          <span className="muted">· {session.profile.name}</span>
        </div>
        <div className="spacer" />
        <span className="muted small-text">
          {plural(stats.files, 'plik', 'pliki', 'plików')} · {plural(stats.folders, 'folder', 'foldery', 'folderów')} · {formatBytes(stats.bytes)}
        </span>
        <button className="icon-btn" title="Odśwież" onClick={() => run(() => vault.reload())}>
          <Icon name="refresh" />
        </button>
        <button className="icon-btn" title="Ustawienia" onClick={() => setDialog({ k: 'settings' })}>
          <Icon name="settings" />
        </button>
        <button className="icon-btn" title="Wyloguj" onClick={onLogout}>
          <Icon name="logout" />
        </button>
      </header>

      <div className="toolbar">
        <nav className="crumbs">
          <button
            className={'crumb' + (dropTarget === null ? ' drop' : '')}
            onClick={() => go(null)}
            onDragOver={(e) => dragOver(e, null)}
            onDragLeave={() => setDropTarget(undefined)}
            onDrop={(e) => drop(e, null)}
          >
            <Icon name="home" size={16} /> Sejf
          </button>
          {crumbs.map((c) => (
            <span key={c.id} className="crumb-wrap">
              <Icon name="right" size={14} />
              <button
                className={'crumb' + (dropTarget === c.id ? ' drop' : '')}
                onClick={() => go(c.id)}
                onDragOver={(e) => dragOver(e, c.id)}
                onDragLeave={() => setDropTarget(undefined)}
                onDrop={(e) => drop(e, c.id)}
              >
                {c.name}
              </button>
            </span>
          ))}
        </nav>
        <div className="spacer" />
        <div className="actions">
          <button onClick={() => setDialog({ k: 'mkdir' })}>
            <Icon name="folderPlus" /> Nowy folder
          </button>
          <button onClick={() => dirInput.current?.click()}>
            <Icon name="folderUp" /> Wgraj folder
          </button>
          <button className="primary" onClick={() => fileInput.current?.click()}>
            <Icon name="upload" /> Wgraj pliki
          </button>
        </div>
        <div className="seg">
          <button className={view === 'grid' ? 'on' : ''} onClick={() => setView('grid')} title="Siatka">
            <Icon name="grid" />
          </button>
          <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')} title="Lista">
            <Icon name="list" />
          </button>
        </div>
      </div>

      {error && (
        <div className="banner error" onClick={() => setError(null)}>
          {error} <span className="muted">(kliknij, aby zamknąć)</span>
        </div>
      )}

      <div className="body">
      <main
        className={'content' + (dropTarget === folder ? ' drop-zone' : '')}
        onClick={() => setSelected(new Set())}
        onDragOver={(e) => dragOver(e, folder)}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDropTarget(undefined);
        }}
        onDrop={(e) => drop(e, folder)}
      >
        {items.length === 0 ? (
          <div className="empty">
            <Icon name="upload" size={40} />
            <p>Folder jest pusty</p>
            <p className="muted">Przeciągnij tu pliki lub foldery albo użyj przycisku „Wgraj pliki”. Pliki są szyfrowane na tym komputerze, zanim trafią do magazynu.</p>
          </div>
        ) : view === 'grid' ? (
          <div className="grid">
            {items.map((e) => (
              <div
                key={e.id}
                className={'tile' + (selected.has(e.id) ? ' sel' : '') + (dropTarget === e.id ? ' drop' : '')}
                onClick={(ev) => clickItem(ev, e)}
                onDoubleClick={() => open(e)}
                draggable
                onDragStart={(ev) => dragStart(ev, e)}
                onDragOver={e.type === 'folder' ? (ev) => dragOver(ev, e.id) : undefined}
                onDragLeave={e.type === 'folder' ? () => setDropTarget(undefined) : undefined}
                onDrop={e.type === 'folder' ? (ev) => drop(ev, e.id) : undefined}
                title={e.name}
              >
                <div className={'tile-icon k-' + kindOf(e)}>
                  <Icon name={kindOf(e)} size={42} />
                </div>
                <div className="tile-name">{e.name}</div>
                <div className="tile-meta muted">{e.type === 'folder' ? `${vault.children(e.id).length} el.` : formatBytes(e.size ?? 0)}</div>
              </div>
            ))}
          </div>
        ) : (
          <table className="list">
            <thead>
              <tr>
                <th>Nazwa</th>
                <th className="num">Rozmiar</th>
                <th>Zmieniono</th>
              </tr>
            </thead>
            <tbody>
              {items.map((e) => (
                <tr
                  key={e.id}
                  className={(selected.has(e.id) ? 'sel' : '') + (dropTarget === e.id ? ' drop' : '')}
                  onClick={(ev) => clickItem(ev, e)}
                  onDoubleClick={() => open(e)}
                  draggable
                  onDragStart={(ev) => dragStart(ev, e)}
                  onDragOver={e.type === 'folder' ? (ev) => dragOver(ev, e.id) : undefined}
                  onDragLeave={e.type === 'folder' ? () => setDropTarget(undefined) : undefined}
                  onDrop={e.type === 'folder' ? (ev) => drop(ev, e.id) : undefined}
                >
                  <td>
                    <span className={'k-' + kindOf(e)}>
                      <Icon name={kindOf(e)} />
                    </span>{' '}
                    {e.name}
                  </td>
                  <td className="num muted">{e.type === 'folder' ? '' : formatBytes(e.size ?? 0)}</td>
                  <td className="muted">{formatDate(e.mtime)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </main>
      {sel.length > 0 && (
        <Sidebar
          vault={vault}
          entries={sel}
          onClose={() => setSelected(new Set())}
          onOpen={open}
          onDownload={download}
          onRename={(e) => setDialog({ k: 'rename', entry: e })}
          onMove={(ids) => setDialog({ k: 'move', ids })}
          onDelete={(ids) => setDialog({ k: 'delete', ids })}
        />
      )}
      </div>

      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const list = [...(e.target.files ?? [])].map((file) => ({ file, dirs: [] }));
          uploads.enqueue(list, folder);
          e.target.value = '';
        }}
      />
      <input
        ref={dirInput}
        type="file"
        hidden
        webkitdirectory=""
        onChange={(e) => {
          const list = [...(e.target.files ?? [])].map((file) => ({
            file,
            dirs: (file.webkitRelativePath || file.name).split('/').slice(0, -1),
          }));
          uploads.enqueue(list, folder);
          e.target.value = '';
        }}
      />

      <UploadPanel uploads={uploads} />

      {viewing && vault.get(viewing) && (
        <Viewer
          vault={vault}
          entry={vault.get(viewing)!}
          siblings={files}
          onNavigate={setViewing}
          onClose={() => setViewing(null)}
          onDownload={download}
        />
      )}

      {dialog?.k === 'mkdir' && (
        <PromptDialog
          title="Nowy folder"
          label="Nazwa folderu"
          initial=""
          confirm="Utwórz"
          onCancel={() => setDialog(null)}
          onSubmit={(name) => vault.mkdir(folder, name).then(() => setDialog(null))}
        />
      )}
      {dialog?.k === 'rename' && (
        <PromptDialog
          title="Zmień nazwę"
          label="Nowa nazwa"
          initial={dialog.entry.name}
          confirm="Zapisz"
          onCancel={() => setDialog(null)}
          onSubmit={(name) => vault.rename(dialog.entry.id, name).then(() => setDialog(null))}
        />
      )}
      {dialog?.k === 'move' && (
        <MoveDialog
          vault={vault}
          ids={dialog.ids}
          current={folder}
          onCancel={() => setDialog(null)}
          onSubmit={(target) => vault.move(dialog.ids, target).then(() => {
            setDialog(null);
            setSelected(new Set());
          })}
        />
      )}
      {dialog?.k === 'delete' && (
        <ConfirmDialog
          title="Usunąć?"
          message={
            dialog.ids.length === 1
              ? `„${vault.get(dialog.ids[0])?.name}” zostanie trwale usunięty${vault.get(dialog.ids[0])?.type === 'folder' ? ' razem z zawartością' : ''}.`
              : `${dialog.ids.length} elementów zostanie trwale usuniętych (foldery razem z zawartością).`
          }
          confirm="Usuń"
          danger
          onCancel={() => setDialog(null)}
          onConfirm={() => vault.remove(dialog.ids).then(() => {
            setDialog(null);
            setSelected(new Set());
          })}
        />
      )}
      {dialog?.k === 'settings' && (
        <Settings
          session={session}
          onClose={() => setDialog(null)}
          onVaultChanged={() => {
            setVault(session.vault);
            go(null);
          }}
          onDeleted={onLogout}
        />
      )}
    </div>
  );
}

/** Collect files (recursively, keeping folder structure) from a drop. */
async function filesFromDrop(dt: DataTransfer): Promise<PendingFile[]> {
  const out: PendingFile[] = [];
  const entries = [...dt.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean) as FileSystemEntry[];
  if (!entries.length) return [...dt.files].map((file) => ({ file, dirs: [] }));

  const readAll = (dir: FileSystemDirectoryEntry) =>
    new Promise<FileSystemEntry[]>((resolve, reject) => {
      const reader = dir.createReader();
      const acc: FileSystemEntry[] = [];
      const next = () =>
        reader.readEntries((batch) => {
          if (!batch.length) resolve(acc);
          else {
            acc.push(...batch);
            next();
          }
        }, reject);
      next();
    });

  const walk = async (e: FileSystemEntry, dirs: string[]): Promise<void> => {
    if (e.isFile) {
      const file = await new Promise<File>((res, rej) => (e as FileSystemFileEntry).file(res, rej));
      out.push({ file, dirs });
    } else if (e.isDirectory) {
      for (const c of await readAll(e as FileSystemDirectoryEntry)) await walk(c, [...dirs, e.name]);
    }
  };
  for (const e of entries) await walk(e, []);
  return out;
}
