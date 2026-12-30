import { useRef, useState, type KeyboardEvent } from 'react';
import { type Entry, type Vault, kindOf, sortTags } from '../lib/vault';
import { formatBytes, formatDate } from '../lib/format';
import { errorText, useT, type Key } from '../lib/i18n';
import { Icon } from './icons';
import { Thumb, formatDuration } from './Thumb';
import { TagLabel, splitTag } from './TagLabel';
import { groupTags, replaceFragment, suggestTags } from '../lib/tags';

interface Props {
  vault: Vault;
  entries: Entry[];
  folder: string | null;
  /** Search results, or null when not searching. */
  results: Entry[] | null;
  /** [tags] in the current search phrase. */
  searchTags: string[];
  /** ![*] (files without tags) in the current search phrase. */
  searchUntagged: boolean;
  onUntaggedClick: () => void;
  onClose: () => void;
  /** Hide the panel. */
  onHide: () => void;
  onOpen: (e: Entry) => void;
  onDownload: (e: Entry) => void;
  onRename: (e: Entry) => void;
  onMove: (ids: string[]) => void;
  onDelete: (ids: string[]) => void;
  onTagClick: (tag: string) => void;
}

export function Sidebar(p: Props) {
  const t = useT();
  const { vault, entries } = p;
  if (!entries.length) return <Overview {...p} />;

  const single = entries.length === 1 ? entries[0] : null;
  const ids = entries.map((e) => e.id);
  const kind = single ? kindOf(single) : null;
  const location = single ? [t('nav.vault'), ...vault.pathOf(single.parent).map((x) => x.name)].join(' / ') : '';
  const totalBytes = entries.reduce((n, e) => n + (e.type === 'file' ? (e.size ?? 0) : 0), 0);
  const folders = entries.filter((e) => e.type === 'folder').length;

  // Tags shared by every selected entry (for a single entry: its tags).
  const common = sortTags(
    (entries[0].tags ?? []).filter((tag) =>
      entries.every((e) => e.tags?.some((x) => x.toLocaleLowerCase() === tag.toLocaleLowerCase())),
    ),
  );

  return (
    <aside className="sidebar" onClick={(e) => e.stopPropagation()}>
      <div className="sidebar-head">
        <span className="muted">{single ? t('side.details') : t('side.selected', { n: entries.length })}</span>
        <button className="icon-btn" title={t('side.deselect')} onClick={p.onClose}>
          <Icon name="close" size={16} />
        </button>
      </div>

      {single ? (
        <>
          <Thumb vault={vault} entry={single} size={56} className="sidebar-icon" />
          <div className="sidebar-name">{single.name}</div>
          <dl className="info">
            <dt>{t('side.type')}</dt>
            <dd>
              {t(`kind.${kind}` as Key)}
              {single.type === 'file' && single.mime ? <span className="muted"> · {single.mime}</span> : null}
            </dd>
            {single.type === 'file' ? (
              <>
                <dt>{t('side.size')}</dt>
                <dd>{formatBytes(single.size ?? 0)}</dd>
                {single.duration ? (
                  <>
                    <dt>{t('side.duration')}</dt>
                    <dd>{formatDuration(single.duration)}</dd>
                  </>
                ) : null}
                {single.uploadName ? (
                  <>
                    <dt>{t('side.uploadName')}</dt>
                    <dd>{single.uploadName}</dd>
                  </>
                ) : null}
                <dt>{t('side.reads')}</dt>
                <dd>{single.reads ?? 0}</dd>
                <dt>MD5</dt>
                <dd>
                  <Md5 key={single.id} vault={vault} entry={single} />
                </dd>
              </>
            ) : (
              <>
                <dt>{t('side.contents')}</dt>
                <dd>{t('browser.items', { n: vault.children(single.id).length })}</dd>
              </>
            )}
            <dt>{t('side.modified')}</dt>
            <dd>{formatDate(single.mtime)}</dd>
            <dt>{t('side.location')}</dt>
            <dd>{location}</dd>
          </dl>
        </>
      ) : (
        <dl className="info">
          <dt>{t('side.files')}</dt>
          <dd>{entries.length - folders}</dd>
          <dt>{t('side.folders')}</dt>
          <dd>{folders}</dd>
          <dt>{t('side.totalSize')}</dt>
          <dd>{formatBytes(totalBytes)}</dd>
        </dl>
      )}

      <TagEditor
        key={ids.join(',')}
        vault={vault}
        label={single ? t('side.tags') : t('side.tagsCommon')}
        tags={common}
        onAdd={(tags) => vault.addTags(ids, tags)}
        onRemove={(tag) => vault.removeTag(ids, tag)}
        onTagClick={p.onTagClick}
      />

      <div className="sidebar-actions">
        {single && (
          <button className="primary" onClick={() => p.onOpen(single)}>
            <Icon name={single.type === 'folder' ? 'folder' : 'right'} /> {t('side.open')}
          </button>
        )}
        {single?.type === 'file' && (
          <button onClick={() => p.onDownload(single)} title={t('side.downloadTitle')}>
            <Icon name="download" /> {t('side.download')}
          </button>
        )}
        {single && (
          <button onClick={() => p.onRename(single)}>
            <Icon name="edit" /> {t('side.rename')}
          </button>
        )}
        <button onClick={() => p.onMove(ids)}>
          <Icon name="move" /> {t('side.move')}
        </button>
        <button className="danger" onClick={() => p.onDelete(ids)}>
          <Icon name="trash" /> {t('side.delete')}
        </button>
      </div>
    </aside>
  );
}

/** Shown when nothing is selected: the current folder and all tags in the vault. */
function Overview({ vault, folder, results, searchTags, searchUntagged, onTagClick, onUntaggedClick, onHide }: Props) {
  const t = useT();
  const current = folder ? vault.get(folder) : null;
  const items = results ?? vault.children(folder);
  const active = new Set(searchTags.map((x) => x.toLocaleLowerCase()));
  const bytes = items.reduce((n, e) => n + (e.type === 'file' ? (e.size ?? 0) : 0), 0);
  const tags = vault.allTags();
  const untagged = vault.untaggedFiles();
  const { plain, groups } = groupTags(tags);
  const isActive = (tag: string) => active.has(tag.toLocaleLowerCase());

  return (
    <aside className="sidebar" onClick={(e) => e.stopPropagation()}>
      <div className="sidebar-head">
        <span className="muted">{results ? t('search.label') : t('side.thisFolder')}</span>
        <button className="icon-btn" title={t('side.hide')} onClick={onHide}>
          <Icon name="close" size={16} />
        </button>
      </div>
      <div className="sidebar-icon k-folder">
        <Icon name={results ? 'search' : 'folder'} size={56} />
      </div>
      <div className="sidebar-name">{results ? t('search.results', { n: results.length }) : (current?.name ?? t('nav.vault'))}</div>
      <dl className="info">
        <dt>{t('side.contents')}</dt>
        <dd>{t('browser.items', { n: items.length })}</dd>
        <dt>{t('side.totalSize')}</dt>
        <dd>{formatBytes(bytes)}</dd>
      </dl>
      <div className="stack-sm">
        <div className="sidebar-label">{t('side.allTags')}</div>
        <p className="hint">{t('search.tagsHint')}</p>
        {tags.length || untagged ? (
          <>
            <div className="tags">
              {untagged > 0 && (
                <button
                  className={'tag untagged' + (searchUntagged ? ' active' : '')}
                  title={t('search.untaggedToggle')}
                  onClick={onUntaggedClick}
                >
                  {t('side.untagged')} <span className="tag-count">{untagged}</span>
                </button>
              )}
              {plain.map((x) => (
                <button
                  key={x.tag}
                  className={'tag' + (isActive(x.tag) ? ' active' : '')}
                  title={t('search.tagToggle', { tag: x.tag })}
                  onClick={() => onTagClick(x.tag)}
                >
                  {x.tag} <span className="tag-count">{x.count}</span>
                </button>
              ))}
            </div>
            {/* "site:onet", "site:wp": a "site:" heading with the values under it. */}
            {groups.map((g) => (
              <div key={g.prefix} className="tag-group">
                <div className="tag-group-head">{g.prefix}:</div>
                <div className="tags">
                  {g.items.map((x) => (
                    <button
                      key={x.tag}
                      className={'tag' + (isActive(x.tag) ? ' active' : '')}
                      title={t('search.tagToggle', { tag: x.tag })}
                      onClick={() => onTagClick(x.tag)}
                    >
                      {x.value} <span className="tag-count">{x.count}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </>
        ) : (
          <p className="hint">{t('side.noTags')}</p>
        )}
      </div>
      <p className="hint">{t('side.hintSelect')}</p>
    </aside>
  );
}

/** The file's MD5: shown with a copy button, or computed on request for files uploaded before checksums. */
function Md5({ vault, entry }: { vault: Vault; entry: Entry }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (entry.md5) {
    const md5 = entry.md5;
    return (
      <span className="hash">
        <code>{md5}</code>
        <button
          className="link-btn"
          onClick={() => {
            void navigator.clipboard.writeText(md5).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
        >
          {copied ? t('side.copied') : t('side.copy')}
        </button>
      </span>
    );
  }
  return (
    <span className="hash">
      <button
        className="link-btn"
        disabled={busy}
        title={t('side.md5ComputeTitle')}
        onClick={() => {
          setBusy(true);
          setError(null);
          vault
            .computeMd5(entry.id)
            .catch((e) => setError(errorText(e)))
            .finally(() => setBusy(false));
        }}
      >
        {busy ? t('side.md5Computing') : t('side.md5Compute')}
      </button>
      {error && <span className="error">{error}</span>}
    </span>
  );
}

function TagEditor({
  vault,
  label,
  tags,
  onAdd,
  onRemove,
  onTagClick,
}: {
  vault: Vault;
  label: string;
  tags: string[];
  onAdd: (tags: string[]) => Promise<void>;
  onRemove: (tag: string) => Promise<void>;
  onTagClick: (tag: string) => void;
}) {
  const t = useT();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  /** Highlighted suggestion (arrow keys), -1 = none: Enter then adds what was typed. */
  const [hi, setHi] = useState(-1);
  const suggestions = focused ? suggestTags(vault.allTags().map((x) => x.tag), text, tags) : [];
  const edit = (v: string) => {
    setText(v);
    setHi(-1);
  };
  /** Picking a suggestion (click, or Enter on the highlighted one) adds it with what was typed before it. */
  const pick = (tag: string) => void commit(replaceFragment(text, tag));

  const commit = async (raw: string) => {
    const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
    if (!parts.length) return;
    setError(null);
    try {
      await onAdd(parts);
      edit('');
      input.current?.focus(); // ready for the next tag
    } catch (e) {
      setError(errorText(e));
    }
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation(); // keep Delete/Backspace/Enter away from the file browser shortcuts
    // Only Enter adds (several at once when separated by commas); typing, picking a
    // suggestion or leaving the field never does.
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown' && suggestions.length) {
      e.preventDefault();
      setHi((hi + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp' && suggestions.length) {
      e.preventDefault();
      setHi(hi <= 0 ? suggestions.length - 1 : hi - 1);
    } else if (e.key === 'Tab' && suggestions.length) {
      // Complete the fragment without adding it yet.
      e.preventDefault();
      edit(replaceFragment(text, suggestions[Math.max(0, hi)]));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (hi >= 0 && suggestions[hi]) pick(suggestions[hi]);
      else void commit(text);
    } else if (e.key === 'Backspace' && !text && tags.length) {
      void onRemove(tags[tags.length - 1]);
    } else if (e.key === 'Escape') {
      if (hi >= 0) setHi(-1);
      else {
        edit('');
        (e.target as HTMLInputElement).blur();
      }
    }
  };

  return (
    <div className="stack-sm">
      <div className="sidebar-label">{label}</div>
      {tags.length > 0 && (
        <div className="tags">
          {tags.map((tag) => (
            <span key={tag} className={'tag' + (splitTag(tag) ? ' kv' : '')}>
              <button className="tag-text" onClick={() => onTagClick(tag)}>
                <TagLabel tag={tag} />
              </button>
              <button className="tag-x" title={t('side.removeTag', { tag })} onClick={() => void onRemove(tag)}>
                <Icon name="close" size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
      <input
        ref={input}
        className="tag-input"
        placeholder={t('side.addTag')}
        value={text}
        onChange={(e) => edit(e.target.value)}
        onKeyDown={onKey}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          setHi(-1);
        }}
        role="combobox"
        aria-expanded={suggestions.length > 0}
        aria-autocomplete="list"
      />
      {suggestions.length > 0 && (
        <ul className="tag-suggest" role="listbox">
          {suggestions.map((s, i) => (
            <li
              key={s}
              role="option"
              aria-selected={i === hi}
              className={i === hi ? 'on' : ''}
              // mousedown, not click: keep the focus in the input
              onMouseDown={(e) => {
                e.preventDefault();
                pick(s);
              }}
              onMouseEnter={() => setHi(i)}
            >
              <TagLabel tag={s} />
            </li>
          ))}
        </ul>
      )}
      {error ? <p className="error">{error}</p> : <p className="hint">{t('side.addTagHint')}</p>}
    </div>
  );
}
