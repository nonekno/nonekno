import { BRAND } from '../lib/brand';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import type { Session } from '../lib/session';
import { type Entry, kindOf, sortTags } from '../lib/vault';
import { errorText, useT } from '../lib/i18n';
import { Icon } from './icons';
import { Viewer } from './Viewer';
import { Thumb } from './Thumb';
import { TagLabel, splitTag } from './TagLabel';
import { hasTag, isSearch, parseQuery, toggleTag, toggleUntagged } from '../lib/search';
import { ConfirmDialog, MoveDialog, PromptDialog } from './Dialogs';
import { Settings } from './Settings';
import { Sidebar } from './Sidebar';
import { ModeToggle } from './Appearance';
import { UploadPanel, useUploads, type PendingFile } from './Uploads';
import { formatBytes, formatDate } from '../lib/format';

/** Same breakpoint as the overlay sidebar in styles.css. */
const isNarrow = () => window.matchMedia('(max-width: 760px)').matches;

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
  const [selected, setSelected] = useState<Set<string>>(() => (route.sel ? new Set([route.sel]) : new Set()));
  const [anchor, setAnchor] = useState<string | null>(null);
  const [view, setView] = useState<'grid' | 'list'>(() => (localStorage.getItem('nk-view') as 'grid' | 'list') || 'grid');
  // On a narrow screen the panel covers the files: start hidden, open on request.
  const [showPanel, setShowPanel] = useState(() => !isNarrow() && localStorage.getItem('nk-panel') !== '0');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [viewing, setViewing] = useState<string | null>(() => route.view);
  const [error, setError] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null | undefined>(undefined);
  const fileInput = useRef<HTMLInputElement>(null);
  const dirInput = useRef<HTMLInputElement>(null);
  const uploads = useUploads(vault);

  // The URL can name a folder that is gone (deleted, other profile): fall back.
  const folder = route.folder && vault.get(route.folder)?.type === 'folder' ? route.folder : null;
  // Search phrase "[tag1] [tag2] words" (see lib/search.ts); searches the whole vault.
  const query = parseQuery(route.q);
  const searching = isSearch(query);
  const searchRef = useRef<HTMLInputElement>(null);
  // Narrow screens: the search box is behind a button (it stays out while a search is on).
  const [searchOpen, setSearchOpen] = useState(false);
  const openSearch = () => {
    setSearchOpen(true);
    setTimeout(() => searchRef.current?.focus());
  };

  const [sort, setSort] = useState<Sort>(readSort);
  useEffect(() => localStorage.setItem('nk-sort', JSON.stringify(sort)), [sort]);
  const items = sortEntries(searching ? vault.search(query) : vault.children(folder), sort);
  /** Click on a column header: sort by it; again: reverse. */
  const sortBy = (key: SortKey) => setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: key !== 'name' }));
  const sortHead = (key: SortKey, label: string, className = '') => (
    <th className={className} aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
      <button className={'th-sort' + (sort.key === key ? ' on' : '')} onClick={() => sortBy(key)}>
        {label}
        <span className="th-arrow">{sort.key === key ? (sort.desc ? '↓' : '↑') : ''}</span>
      </button>
    </th>
  );
  const crumbs = vault.pathOf(folder);
  const files = items.filter((e) => e.type === 'file');
  const stats = vault.stats();
  // Drops and new folders go to the current folder (also while search results are shown).
  const target = folder;

  useEffect(() => localStorage.setItem('nk-view', view), [view]);
  // Files uploaded before previews existed get them in the background, folder by folder.
  useEffect(() => vault.ensurePreviews(items));
  // Remember the choice made on a wide screen only, so a phone doesn't turn the panel off on the desktop.
  useEffect(() => {
    if (!isNarrow()) localStorage.setItem('nk-panel', showPanel ? '1' : '0');
  }, [showPanel]);
  // Browser history: every folder / tag change is a history entry, so Back and
  // Forward (buttons, Alt+arrows, mouse) work. Only random ids go in the hash.
  useEffect(() => {
    const onPop = () => {
      const r = readRoute();
      setRoute(r);
      setSelected(r.sel ? new Set([r.sel]) : new Set());
      setAnchor(r.sel);
      setViewing(r.view);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  // The URL also names the selected item (one) and the open file, so a reload or a
  // link opened in a new tab shows the same thing. Selecting replaces the history
  // entry; folders, searches and opening a file add one.
  const selId = selected.size === 1 ? [...selected][0] : null;
  const shownSel = selId && vault.get(selId) ? selId : null;
  const shownView = viewing && vault.get(viewing)?.type === 'file' ? viewing : null;
  useEffect(() => {
    const want = routeHash({ folder, q: route.q, sel: shownSel, view: shownView });
    if (location.hash !== want) history.replaceState(history.state, '', want || location.pathname + location.search);
  }, [folder, route.q, shownSel, shownView]);

  /** `replace`: update the URL without a new history entry (typing in the search box). */
  function navigate(next: Omit<Route, 'sel' | 'view'>, replace = false) {
    const h = routeHash({ ...next, sel: null, view: null });
    if (location.hash !== h) {
      const url = h || location.pathname + location.search;
      if (replace) history.replaceState(history.state, '', url);
      else history.pushState(null, '', url);
    }
    setRoute({ ...next, sel: null, view: null });
    setSelected(new Set());
    setAnchor(null);
    setViewing(null);
  }

  function go(id: string | null) {
    navigate({ folder: id, q: '' });
  }

  /** Go to the item's folder (leaving any search) and select it, e.g. a file just uploaded. */
  function reveal(id: string) {
    const e = vault.get(id);
    if (!e) return;
    if (folder !== e.parent || route.q) navigate({ folder: e.parent, q: '' });
    setSelected(new Set([id]));
    setAnchor(id);
    setViewing(null);
    setShowPanel(true); // its details, also where the panel starts hidden (narrow screens)
    setTimeout(() => document.querySelector('.tile.sel, tr.sel')?.scrollIntoView({ block: 'nearest' }));
  }

  /** Clicking a tag anywhere adds "[tag]" at the start of the search phrase, or removes it. */
  function clickTag(tag: string) {
    navigate({ folder, q: toggleTag(route.q, tag) });
  }

  // Starting or clearing a search is a history step; refining it while typing is not.
  const setSearch = (q: string) => navigate({ folder, q }, route.q.trim() !== '' && q.trim() !== '');
  const clearSearch = () => navigate({ folder, q: '' });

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
    else {
      // A history entry of its own: Back closes the viewer.
      history.pushState({ nkViewer: true }, '', routeHash({ folder, q: route.q, sel: shownSel, view: e.id }));
      setViewing(e.id);
    }
  }

  function closeViewer() {
    if (history.state?.nkViewer) history.back(); // popstate clears `viewing`
    else setViewing(null);
  }

  /** Link target of an item, for "open in new tab" (middle click, context menu). */
  const hrefOf = (e: Entry) =>
    (e.type === 'folder' ? routeHash({ folder: e.id, q: '', sel: null, view: null }) : routeHash({ folder: e.parent, q: '', sel: e.id, view: e.id })) || '#';

  // Every file shown in the viewer counts as read: opened from the list, by the arrows,
  // from a link or by Back / Forward. (The ref skips React's double effect run in dev.)
  const counted = useRef<string | null>(null);
  useEffect(() => {
    if (shownView && counted.current !== shownView) vault.markRead(shownView);
    counted.current = shownView;
  }, [shownView, vault]);

  function download(e: Entry) {
    vault.markRead(e.id);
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
    if (ev.key === '/' || (ev.key === 'k' && (ev.ctrlKey || ev.metaKey))) {
      ev.preventDefault();
      openSearch();
      return;
    }
    const sel = [...selected];
    if (ev.key === 'Delete' && sel.length) setDialog({ k: 'delete', ids: sel });
    else if (ev.key === 'F2' && sel.length === 1) setDialog({ k: 'rename', entry: vault.get(sel[0])! });
    else if (ev.key === 'Enter' && sel.length === 1) open(vault.get(sel[0])!);
    else if (ev.key === 'Backspace' && searching) clearSearch();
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
      if (ids.length) {
        await run(() => vault.move(ids, to));
        // The moved items left this folder: drop the selection, so the URL is the folder's again.
        setSelected(new Set());
        setAnchor(null);
      }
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
        {sortTags(e.tags).slice(0, max).map((tag) => (
          <button
            key={tag}
            className={'tag small' + (splitTag(tag) ? ' kv' : '') + (hasTag(route.q, tag) ? ' active' : '')}
            title={t('search.tagToggle', { tag })}
            onClick={(ev) => {
              ev.stopPropagation();
              clickTag(tag);
            }}
            onDoubleClick={(ev) => ev.stopPropagation()}
          >
            <TagLabel tag={tag} />
          </button>
        ))}
        {e.tags.length > max && <span className="tag small more">+{e.tags.length - max}</span>}
      </span>
    ) : null;

  return (
    <div className={'app' + (showPanel ? ' has-sidebar' : '')} tabIndex={0} onKeyDown={onKey}>
      <header className="topbar">
        <div className="brand small">
          <a
            className="wordmark home-link"
            href={location.pathname + location.search}
            title={t('nav.home')}
            onClick={(e) => {
              e.preventDefault();
              go(null);
            }}
          >
            <span className="brand-full">{BRAND}</span>
            <span className="brand-short">{[...BRAND].slice(0, 2).join('')}</span>
          </a>
          <span className="profile-chip">{session.profile.name}</span>
        </div>
        <button
          className={'icon-btn search-toggle' + (searchOpen || route.q ? ' on' : '')}
          title={t('search.label')}
          onClick={() => {
            if (searchOpen || route.q) {
              clearSearch();
              setSearchOpen(false);
            } else openSearch();
          }}
        >
          <Icon name="search" />
        </button>
        <div className={'search' + (route.q ? ' on' : '') + (searchOpen || route.q ? ' open' : '')}>
          <Icon name="search" size={16} />
          <input
            ref={searchRef}
            value={route.q}
            placeholder={t('search.placeholder')}
            aria-label={t('search.label')}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') {
                clearSearch();
                setSearchOpen(false);
                e.currentTarget.blur();
              }
            }}
          />
          {route.q && (
            <button
              className="icon-btn"
              title={t('search.clear')}
              onClick={() => {
                clearSearch();
                setSearchOpen(false);
              }}
            >
              <Icon name="close" size={14} />
            </button>
          )}
        </div>
        <div className="spacer" />
        <span className="muted small-text hide-narrow">
          {t('top.files', { n: stats.files })} · {t('top.folders', { n: stats.folders })} · {formatBytes(stats.bytes)}
        </span>
        <ModeToggle />
        <button className="icon-btn" title={t('top.settings')} onClick={() => setDialog({ k: 'settings' })}>
          <Icon name="settings" />
        </button>
        <button className="primary" onClick={onLogout} title={t('top.logout')}>
          <Icon name="lock" /> <span className="hide-narrow">{t('top.logout')}</span>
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
          {searching && (
            <span className="crumb-wrap">
              <Icon name="right" size={14} />
              <span className="results-crumb">
                <Icon name="search" size={14} /> {t('search.results', { n: items.length })}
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
        <button className="icon-btn" title={t('top.refresh')} onClick={() => run(() => vault.reload())}>
          <Icon name="refresh" />
        </button>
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
              <Icon name={searching ? 'search' : 'upload'} size={40} />
              {searching ? (
                <p>{t('search.none')}</p>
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
                  {/* Covers the tile: right click / middle click open it in a new tab. */}
                  <a className="tile-link" href={hrefOf(e)} aria-label={e.name} tabIndex={-1} draggable={false} onClick={(ev) => ev.preventDefault()} />
                  <Thumb vault={vault} entry={e} size={42} className="tile-icon" />
                  <div className="tile-name">{e.name}</div>
                  <div className="tile-meta muted">
                    {searching && <>{e.parent ? vault.get(e.parent)?.name : t('nav.vault')} · </>}
                    {e.type === 'folder' && t('browser.items', { n: vault.children(e.id).length })}
                  </div>
                  {tagChips(e, 3)}
                </div>
              ))}
            </div>
          ) : (
            <table className="list">
              <thead>
                <tr>
                  {sortHead('name', t('col.name'))}
                  <th>{t('col.tags')}</th>
                  {sortHead('size', t('col.size'), 'num')}
                  {sortHead('mtime', t('col.modified'))}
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
                      <a className="row-link" href={hrefOf(e)} onClick={(ev) => ev.preventDefault()} draggable={false}>
                        {e.name}
                      </a>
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
            results={searching ? items : null}
            searchTags={query.tags}
            searchUntagged={query.untagged}
            onUntaggedClick={() => navigate({ folder, q: toggleUntagged(route.q) })}
            onClose={() => {
              setSelected(new Set());
              if (isNarrow()) setShowPanel(false);
            }}
            onHide={() => setShowPanel(false)}
            onOpen={open}
            onDownload={download}
            onRename={(e) => setDialog({ k: 'rename', entry: e })}
            onMove={(ids) => setDialog({ k: 'move', ids })}
            onDelete={(ids) => setDialog({ k: 'delete', ids })}
            onTagClick={clickTag}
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

      <UploadPanel uploads={uploads} vault={vault} onReveal={reveal} />

      {viewing && vault.get(viewing) && (
        <Viewer
          vault={vault}
          entry={vault.get(viewing)!}
          siblings={files}
          onNavigate={setViewing}
          onClose={closeViewer}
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

type SortKey = 'name' | 'size' | 'mtime';
interface Sort {
  key: SortKey;
  desc: boolean;
}

function readSort(): Sort {
  try {
    const s = JSON.parse(localStorage.getItem('nk-sort') ?? '');
    if (['name', 'size', 'mtime'].includes(s?.key)) return { key: s.key, desc: !!s.desc };
  } catch {}
  return { key: 'name', desc: false };
}

const byName = (a: Entry, b: Entry) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

/** Folders first (by name when sorting by size: they show none), then files by the chosen column; ties by name. */
export function sortEntries(list: Entry[], sort: Sort): Entry[] {
  const dir = sort.desc ? -1 : 1;
  return [...list].sort((a, b) => {
    if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
    let c = 0;
    if (sort.key === 'name') c = byName(a, b);
    else if (sort.key === 'mtime') c = (a.mtime ?? 0) - (b.mtime ?? 0);
    else if (a.type === 'file') c = (a.size ?? 0) - (b.size ?? 0);
    else return byName(a, b);
    return c * dir || byName(a, b);
  });
}

interface Route {
  folder: string | null;
  /** Search phrase, '' when not searching. */
  q: string;
  /** The selected item, when exactly one is selected. */
  sel: string | null;
  /** The file open in the viewer. */
  view: string | null;
}

const ID = '([A-Za-z0-9_-]+)';
const ROUTE_RE = new RegExp('^#/(?:f/' + ID + '/?)?(?:s/' + ID + '/?)?(?:v/' + ID + '/?)?(?:(q|t)/(.*))?$');

/**
 * #/f/<folderId>/s/<selectedId>/v/<openFileId>/q/<phrase>, every part optional; root =
 * no hash. Only random ids and the search phrase appear. (#/t/<tag> from older links = "[tag]".)
 */
function readRoute(): Route {
  const m = ROUTE_RE.exec(location.hash);
  if (!m) return { folder: null, q: '', sel: null, view: null };
  let q = '';
  try {
    q = m[5] ? decodeURIComponent(m[5]) : '';
  } catch {}
  if (m[4] === 't' && q) q = '[' + q + ']';
  return { folder: m[1] ?? null, sel: m[2] ?? null, view: m[3] ?? null, q };
}

function routeHash(r: Route): string {
  const parts = [r.folder && 'f/' + r.folder, r.sel && 's/' + r.sel, r.view && 'v/' + r.view, r.q && 'q/' + encodeURIComponent(r.q)].filter(Boolean);
  return parts.length ? '#/' + parts.join('/') : '';
}
