import { BRAND } from '../lib/brand';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import type { Session } from '../lib/session';
import { type Entry, kindOf } from '../lib/vault';
import { errorText, useT } from '../lib/i18n';
import { Icon } from './icons';
import { Viewer } from './Viewer';
import { Thumb } from './Thumb';
import { ConfirmDialog, MoveDialog, PromptDialog } from './Dialogs';
import { Settings } from './Settings';
import { Sidebar } from './Sidebar';
import { ModeToggle } from './Appearance';
import { UploadPanel, useUploads, type PendingFile } from './Uploads';
import { formatBytes, formatDate } from '../lib/format';

type Dialog =
  | { k: 'mkdir' }
  | { k: 'rename'; entry: Entry }
  | { k: 'move'; ids: string[] }
  | { k: 'delete'; ids: string[] }
  | { k: 'settings' }
  | null;

const DRAG_TYPE = 'application/x-nonekno-ids';

export function Browser({ session, onLogout }: { session: Session; onLogout: () => void }) {
  const t = useT();
  const [vault, setVault] = useState(session.vault);
  useSyncExternalStore(
    useCallback((cb) => vault.subscribe(cb), [vault]),
    () => vault.version,
  );
  const [route, setRoute] = useState<Route>(readRoute);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [view, setView] = useState<'grid' | 'list'>(() => (localStorage.getItem('nk-view') as 'grid' | 'list') || 'grid');
  const [showPanel, setShowPanel] = useState(() => localStorage.getItem('nk-panel') !== '0');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null | undefined>(undefined);
  const fileInput = useRef<HTMLInputElement>(null);
  const dirInput = useRef<HTMLInputElement>(null);
  const uploads = useUploads(vault);

  // The URL can name a folder or tag that is gone (deleted, other profile): fall back.
  const folder = route.folder && vault.get(route.folder)?.type === 'folder' ? route.folder : null;
  const tagFilter = route.tag ? (vault.allTags().find((x) => x.tag.toLocaleLowerCase() === route.tag!.toLocaleLowerCase())?.tag ?? null) : null;

  const items = tagFilter ? vault.byTag(tagFilter) : vault.children(folder);
  const crumbs = vault.pathOf(folder);
  const files = items.filter((e) => e.type === 'file');
  const stats = vault.stats();
  // Drops and new folders go to the current folder (also while a tag is shown).
  const target = folder;

  useEffect(() => localStorage.setItem('nk-view', view), [view]);
  // Files uploaded before previews existed get them in the background, folder by folder.
  useEffect(() => vault.ensurePreviews(items));
  useEffect(() => localStorage.setItem('nk-panel', showPanel ? '1' : '0'), [showPanel]);
  // Browser history: every folder / tag change is a history entry, so Back and
  // Forward (buttons, Alt+arrows, mouse) work. Only random ids go in the hash.
  useEffect(() => {
    const onPop = () => {
      setRoute(readRoute());
      setSelected(new Set());
      setAnchor(null);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  useEffect(() => {
    // Keep the URL canonical when the route fell back (no new history entry).
    const want = routeHash({ folder, tag: tagFilter });
    if (location.hash !== want) history.replaceState(history.state, '', want || location.pathname + location.search);
  }, [folder, tagFilter]);

  function navigate(next: Route) {
    const h = routeHash(next);
    if (location.hash !== h) history.pushState(null, '', h || location.pathname + location.search);
    setRoute(next);
    setSelected(new Set());
    setAnchor(null);
  }

  function go(id: string | null) {
    navigate({ folder: id, tag: null });
  }

  function showTag(tag: string) {
    navigate({ folder, tag });
    setShowPanel(true);
  }

  const clearTag = () => navigate({ folder, tag: null });

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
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
    if ((ev.target as HTMLElement).tagName === 'INPUT') return;
    const sel = [...selected];
    if (ev.key === 'Delete' && sel.length) setDialog({ k: 'delete', ids: sel });
    else if (ev.key === 'F2' && sel.length === 1) setDialog({ k: 'rename', entry: vault.get(sel[0])! });
    else if (ev.key === 'Enter' && sel.length === 1) open(vault.get(sel[0])!);
    else if (ev.key === 'Backspace' && tagFilter) clearTag();
    else if (ev.key === 'Backspace' && folder) go(vault.get(folder)?.parent ?? null);
    else if (ev.key === 'a' && (ev.ctrlKey || ev.metaKey)) {
      ev.preventDefault();
      setSelected(new Set(items.map((x) => x.id)));
    } else if (ev.key === 'Escape') setSelected(new Set());
  }

  // --- drag & drop: OS files -> upload; own items -> move -------------------------
  function dragOver(ev: DragEvent, to: string | null) {
    const types = ev.dataTransfer.types;
    if (!types.includes('Files') && !types.includes(DRAG_TYPE)) return;
    ev.preventDefault();
    ev.stopPropagation();
    ev.dataTransfer.dropEffect = types.includes(DRAG_TYPE) ? 'move' : 'copy';
    setDropTarget(to);
  }

  async function drop(ev: DragEvent, to: string | null) {
    ev.preventDefault();
    ev.stopPropagation();
    setDropTarget(undefined);
    const own = ev.dataTransfer.getData(DRAG_TYPE);
    if (own) {
      const ids = (JSON.parse(own) as string[]).filter((id) => id !== to);
      if (ids.length) await run(() => vault.move(ids, to));
      return;
    }
    const pending = await filesFromDrop(ev.dataTransfer);
    if (pending.length) uploads.enqueue(pending, to);
  }

  function dragStart(ev: DragEvent, e: Entry) {
    const ids = selected.has(e.id) ? [...selected] : [e.id];
    if (!selected.has(e.id)) setSelected(new Set([e.id]));
    ev.dataTransfer.setData(DRAG_TYPE, JSON.stringify(ids));
    ev.dataTransfer.effectAllowed = 'move';
  }

  const folderDnD = (e: Entry) =>
    e.type === 'folder'
      ? {
          onDragOver: (ev: DragEvent) => dragOver(ev, e.id),
          onDragLeave: () => setDropTarget(undefined),
          onDrop: (ev: DragEvent) => drop(ev, e.id),
        }
      : {};

  const sel = [...selected].map((id) => vault.get(id)).filter(Boolean) as Entry[];
  const tagChips = (e: Entry, max: number) =>
    e.tags?.length ? (
      <span className="tags inline">
        {e.tags.slice(0, max).map((tag) => (
          <span key={tag} className="tag small">
            {tag}
          </span>
        ))}
        {e.tags.length > max && <span className="tag small more">+{e.tags.length - max}</span>}
      </span>
    ) : null;

  return (
    <div className={'app' + (showPanel ? ' has-sidebar' : '')} tabIndex={0} onKeyDown={onKey}>
      <header className="topbar">
        <div className="brand small">
          <strong className="wordmark">{BRAND}</strong>
          <span className="profile-chip">{session.profile.name}</span>
        </div>
        <div className="spacer" />
        <span className="muted small-text">
          {t('top.files', { n: stats.files })} · {t('top.folders', { n: stats.folders })} · {formatBytes(stats.bytes)}
        </span>
        <ModeToggle />
        <button className="icon-btn" title={t('top.refresh')} onClick={() => run(() => vault.reload())}>
          <Icon name="refresh" />
        </button>
        <button className="icon-btn" title={t('top.settings')} onClick={() => setDialog({ k: 'settings' })}>
          <Icon name="settings" />
        </button>
        <button className="primary" onClick={onLogout}>
          <Icon name="lock" /> {t('top.logout')}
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
            <Icon name="home" size={16} /> {t('nav.vault')}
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
          {tagFilter && (
            <span className="crumb-wrap">
              <Icon name="right" size={14} />
              <span className="tag active">
                <span className="tag-text">
                  <Icon name="tag" size={13} /> {tagFilter}
                </span>
                <button className="tag-x" title={t('nav.clearTag')} onClick={clearTag}>
                  <Icon name="close" size={12} />
                </button>
              </span>
            </span>
          )}
        </nav>
        <div className="spacer" />
        <div className="actions">
          <button onClick={() => setDialog({ k: 'mkdir' })}>
            <Icon name="folderPlus" /> {t('tb.newFolder')}
          </button>
          <button onClick={() => dirInput.current?.click()}>
            <Icon name="folderUp" /> {t('tb.uploadFolder')}
          </button>
          <button className="primary" onClick={() => fileInput.current?.click()}>
            <Icon name="upload" /> {t('tb.uploadFiles')}
          </button>
        </div>
        <div className="seg">
          <button className={view === 'grid' ? 'on' : ''} onClick={() => setView('grid')} title={t('tb.grid')}>
            <Icon name="grid" />
          </button>
          <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')} title={t('tb.list')}>
            <Icon name="list" />
          </button>
        </div>
        <button className={'icon-btn toggle' + (showPanel ? ' on' : '')} onClick={() => setShowPanel(!showPanel)} title={t('tb.details')}>
          <Icon name="sidebar" />
        </button>
      </div>

      {error && (
        <div className="banner error" onClick={() => setError(null)}>
          {error} <span className="muted">{t('browser.dismiss')}</span>
        </div>
      )}

      <div className="body">
        <main
          className={'content' + (dropTarget === target && dropTarget !== undefined ? ' drop-zone' : '')}
          onClick={() => setSelected(new Set())}
          onDragOver={(e) => dragOver(e, target)}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target) setDropTarget(undefined);
          }}
          onDrop={(e) => drop(e, target)}
        >
          {items.length === 0 ? (
            <div className="empty">
              <Icon name={tagFilter ? 'tag' : 'upload'} size={40} />
              {tagFilter ? (
                <p>{t('browser.emptyTag', { tag: tagFilter })}</p>
              ) : (
                <>
                  <p>{t('browser.empty')}</p>
                  <p className="muted">{t('browser.emptyHint')}</p>
                </>
              )}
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
                  {...folderDnD(e)}
                  title={e.name}
                >
                  <Thumb vault={vault} entry={e} size={42} className="tile-icon" />
                  <div className="tile-name">{e.name}</div>
                  <div className="tile-meta muted">
                    {e.type === 'folder' ? t('browser.items', { n: vault.children(e.id).length }) : formatBytes(e.size ?? 0)}
                  </div>
                  {tagChips(e, 2)}
                </div>
              ))}
            </div>
          ) : (
            <table className="list">
              <thead>
                <tr>
                  <th>{t('col.name')}</th>
                  <th>{t('col.tags')}</th>
                  <th className="num">{t('col.size')}</th>
                  <th>{t('col.modified')}</th>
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
                    {...folderDnD(e)}
                  >
                    <td>
                      <Thumb vault={vault} entry={e} size={18} className="row-icon" />{' '}
                      {e.name}
                    </td>
                    <td>{tagChips(e, 4)}</td>
                    <td className="num muted">{e.type === 'folder' ? '' : formatBytes(e.size ?? 0)}</td>
                    <td className="muted">{formatDate(e.mtime)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </main>
        {showPanel && (
          <Sidebar
            vault={vault}
            entries={sel}
            folder={folder}
            tagFilter={tagFilter}
            onClose={() => setSelected(new Set())}
            onOpen={open}
            onDownload={download}
            onRename={(e) => setDialog({ k: 'rename', entry: e })}
            onMove={(ids) => setDialog({ k: 'move', ids })}
            onDelete={(ids) => setDialog({ k: 'delete', ids })}
            onTagClick={showTag}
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
          uploads.enqueue(list, target);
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
          uploads.enqueue(list, target);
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
          title={t('dlg.newFolder')}
          label={t('dlg.folderName')}
          initial=""
          confirm={t('dlg.create')}
          onCancel={() => setDialog(null)}
          onSubmit={(name) => vault.mkdir(target, name).then(() => setDialog(null))}
        />
      )}
      {dialog?.k === 'rename' && (
        <PromptDialog
          title={t('dlg.rename')}
          label={t('dlg.newName')}
          initial={dialog.entry.name}
          confirm={t('dlg.save')}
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
          onSubmit={(to) =>
            vault.move(dialog.ids, to).then(() => {
              setDialog(null);
              setSelected(new Set());
            })
          }
        />
      )}
      {dialog?.k === 'delete' && (
        <ConfirmDialog
          title={t('dlg.deleteTitle')}
          message={
            dialog.ids.length === 1
              ? t(vault.get(dialog.ids[0])?.type === 'folder' ? 'dlg.deleteFolder' : 'dlg.deleteOne', { name: vault.get(dialog.ids[0])?.name ?? '' })
              : t('dlg.deleteMany', { n: dialog.ids.length })
          }
          confirm={t('dlg.delete')}
          danger
          onCancel={() => setDialog(null)}
          onConfirm={() =>
            vault.remove(dialog.ids).then(() => {
              setDialog(null);
              setSelected(new Set());
            })
          }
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

interface Route {
  folder: string | null;
  tag: string | null;
}

/** #/f/<folderId>, #/t/<tag>, #/f/<folderId>/t/<tag>; root = no hash. */
function readRoute(): Route {
  const m = /^#\/(?:f\/([A-Za-z0-9_-]+)\/?)?(?:t\/(.+))?$/.exec(location.hash);
  if (!m) return { folder: null, tag: null };
  let tag: string | null = null;
  try {
    tag = m[2] ? decodeURIComponent(m[2]) : null;
  } catch {}
  return { folder: m[1] ?? null, tag };
}

function routeHash(r: Route): string {
  const parts = [r.folder ? `f/${r.folder}` : '', r.tag ? `t/${encodeURIComponent(r.tag)}` : ''].filter(Boolean);
  return parts.length ? '#/' + parts.join('/') : '';
}
