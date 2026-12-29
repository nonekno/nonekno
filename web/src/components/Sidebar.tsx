import { useId, useState, type KeyboardEvent } from 'react';
import { type Entry, type Vault, kindOf } from '../lib/vault';
import { formatBytes, formatDate } from '../lib/format';
import { errorText, useT, type Key } from '../lib/i18n';
import { Icon } from './icons';
import { Thumb, formatDuration } from './Thumb';
import { TagLabel, splitTag } from './TagLabel';

interface Props {
  vault: Vault;
  entries: Entry[];
  folder: string | null;
  /** Search results, or null when not searching. */
  results: Entry[] | null;
  /** [tags] in the current search phrase. */
  searchTags: string[];
  onClose: () => void;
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
  const common = (entries[0].tags ?? []).filter((tag) =>
    entries.every((e) => e.tags?.some((x) => x.toLocaleLowerCase() === tag.toLocaleLowerCase())),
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
function Overview({ vault, folder, results, searchTags, onTagClick }: Props) {
  const t = useT();
  const current = folder ? vault.get(folder) : null;
  const items = results ?? vault.children(folder);
  const active = new Set(searchTags.map((x) => x.toLocaleLowerCase()));
  const bytes = items.reduce((n, e) => n + (e.type === 'file' ? (e.size ?? 0) : 0), 0);
  const tags = vault.allTags();

  return (
    <aside className="sidebar" onClick={(e) => e.stopPropagation()}>
      <div className="sidebar-head">
        <span className="muted">{results ? t('search.label') : t('side.thisFolder')}</span>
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
        {tags.length ? (
          <div className="tags">
            {tags.map((x) => (
              <button
                key={x.tag}
                className={'tag' + (splitTag(x.tag) ? ' kv' : '') + (active.has(x.tag.toLocaleLowerCase()) ? ' active' : '')}
                title={t('search.tagToggle', { tag: x.tag })}
                onClick={() => onTagClick(x.tag)}
              >
                <TagLabel tag={x.tag} /> <span className="tag-count">{x.count}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="hint">{t('side.noTags')}</p>
        )}
      </div>
      <p className="hint">{t('side.hintSelect')}</p>
    </aside>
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
  const listId = useId();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const have = new Set(tags.map((x) => x.toLocaleLowerCase()));
  const suggestions = vault.allTags().filter((x) => !have.has(x.tag.toLocaleLowerCase()));

  const commit = async (raw: string) => {
    const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
    if (!parts.length) return;
    setError(null);
    try {
      await onAdd(parts);
      setText('');
    } catch (e) {
      setError(errorText(e));
    }
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation(); // keep Delete/Backspace/Enter away from the file browser shortcuts
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      void commit(text);
    } else if (e.key === 'Backspace' && !text && tags.length) {
      void onRemove(tags[tags.length - 1]);
    } else if (e.key === 'Escape') {
      setText('');
      (e.target as HTMLInputElement).blur();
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
        className="tag-input"
        placeholder={t('side.addTag')}
        value={text}
        list={listId}
        onChange={(e) => {
          const v = e.target.value;
          // Picking a suggestion from the datalist adds it right away.
          if (suggestions.some((s) => s.tag === v)) void commit(v);
          else setText(v);
        }}
        onKeyDown={onKey}
        onBlur={() => void commit(text)}
      />
      <datalist id={listId}>
        {suggestions.map((s) => (
          <option key={s.tag} value={s.tag} />
        ))}
      </datalist>
      {error ? <p className="error">{error}</p> : <p className="hint">{t('side.addTagHint')}</p>}
    </div>
  );
}
