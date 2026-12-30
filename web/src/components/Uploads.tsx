import { useEffect, useRef, useState } from 'react';
import type { Vault } from '../lib/vault';
import { formatBytes } from '../lib/format';
import { Icon } from './icons';
import { errorText, useT } from '../lib/i18n';

export interface PendingFile {
  file: File;
  /** Folder path relative to the target folder (for folder uploads). */
  dirs: string[];
}

interface Job {
  id: number;
  file: File;
  dirs: string[];
  parent: string | null;
  done: number;
  status: 'queued' | 'uploading' | 'done' | 'error' | 'cancelled';
  error?: string;
  abort?: AbortController;
  /** The uploaded file's entry, once done. */
  entryId?: string;
}

let seq = 0;

export function useUploads(vault: Vault) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const running = useRef(false);
  const jobsRef = useRef(jobs);
  jobsRef.current = jobs;

  const patch = (id: number, p: Partial<Job>) => setJobs((js) => js.map((j) => (j.id === id ? { ...j, ...p } : j)));

  function enqueue(files: PendingFile[], parent: string | null) {
    setJobs((js) => [
      ...js,
      ...files.map((f) => ({ id: ++seq, file: f.file, dirs: f.dirs, parent, done: 0, status: 'queued' as const })),
    ]);
  }

  useEffect(() => {
    if (running.current) return;
    const next = jobs.find((j) => j.status === 'queued');
    if (!next) return;
    running.current = true;
    const abort = new AbortController();
    patch(next.id, { status: 'uploading', abort });
    (async () => {
      try {
        const parent = next.dirs.length ? await vault.ensurePath(next.parent, next.dirs) : next.parent;
        const entry = await vault.upload(next.file, next.file.name, parent, (p) => patch(next.id, { done: p.done }), abort.signal);
        patch(next.id, { status: 'done', done: next.file.size, abort: undefined, entryId: entry.id });
      } catch (e: any) {
        patch(next.id, abort.signal.aborted ? { status: 'cancelled', abort: undefined } : { status: 'error', error: errorText(e), abort: undefined });
      } finally {
        running.current = false;
        setJobs((js) => [...js]); // kick the effect for the next job
      }
    })();
  }, [jobs, vault]);

  const active = jobs.some((j) => j.status === 'queued' || j.status === 'uploading');
  useEffect(() => {
    if (!active) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [active]);

  return {
    jobs,
    active,
    enqueue,
    cancel(id: number) {
      const j = jobsRef.current.find((x) => x.id === id);
      if (j?.status === 'uploading') j.abort?.abort();
      else if (j?.status === 'queued') patch(id, { status: 'cancelled' });
    },
    retry(id: number) {
      patch(id, { status: 'queued', done: 0, error: undefined });
    },
    clearFinished() {
      setJobs((js) => js.filter((j) => j.status === 'queued' || j.status === 'uploading'));
    },
  };
}

const HIDE_AFTER_MS = 4000;

export function UploadPanel({
  uploads,
  vault,
  onReveal,
}: {
  uploads: ReturnType<typeof useUploads>;
  vault: Vault;
  /** Show an uploaded file: go to its folder and select it. */
  onReveal: (id: string) => void;
}) {
  const t = useT();
  const [collapsed, setCollapsed] = useState(false);
  const [hover, setHover] = useState(false);
  const { jobs } = uploads;
  const totalBytes = jobs.reduce((n, j) => n + j.file.size, 0);
  const doneBytes = jobs.reduce((n, j) => n + (j.status === 'done' ? j.file.size : j.done), 0);
  const remaining = jobs.filter((j) => j.status === 'queued' || j.status === 'uploading').length;
  const failed = jobs.filter((j) => j.status === 'error').length;

  // Everything uploaded without errors: the panel goes away by itself (not while hovered).
  // With errors it stays, so they can be read and retried.
  const finishedOk = jobs.length > 0 && remaining === 0 && failed === 0;
  useEffect(() => {
    if (!finishedOk || hover) return;
    const timer = setTimeout(() => uploads.clearFinished(), HIDE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [finishedOk, hover, jobs.length]);

  if (!jobs.length) return null;
  return (
    <div className="uploads" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <div className="uploads-head" onClick={() => setCollapsed(!collapsed)}>
        <Icon name="upload" size={16} />
        <strong>{remaining ? t('up.working', { n: remaining }) : failed ? t('up.errors', { n: failed }) : t('up.allDone')}</strong>
        <span className="muted">
          {formatBytes(doneBytes)} / {formatBytes(totalBytes)}
        </span>
        <div className="spacer" />
        {!uploads.active && (
          <button
            className="link"
            onClick={(e) => {
              e.stopPropagation();
              uploads.clearFinished();
            }}
          >
            {t('up.clear')}
          </button>
        )}
      </div>
      <div className="bar">
        <div style={{ width: `${totalBytes ? (100 * doneBytes) / totalBytes : 100}%` }} />
      </div>
      {!collapsed && (
        <ul>
          {jobs.map((j) => {
            const path = [...j.dirs, j.file.name].join('/');
            // Done and still in the vault (not deleted meanwhile): the name leads to the file.
            const target = j.status === 'done' && j.entryId && vault.get(j.entryId) ? j.entryId : null;
            return (
              <li key={j.id} className={'job ' + j.status}>
                {target ? (
                  <button className="job-name link-btn" title={t('up.reveal', { name: path })} onClick={() => onReveal(target)}>
                    {path}
                  </button>
                ) : (
                  <div className="job-name" title={path}>
                    {path}
                  </div>
                )}
                <div className="job-meta">
                  {j.status === 'uploading' && t('up.progress', { pct: Math.floor((100 * j.done) / Math.max(1, j.file.size)), size: formatBytes(j.file.size) })}
                  {j.status === 'queued' && t('up.queued', { size: formatBytes(j.file.size) })}
                  {j.status === 'done' && '✓'}
                  {j.status === 'cancelled' && t('up.cancelled')}
                  {j.status === 'error' && <span className="error" title={j.error}>{t('up.error', { msg: j.error ?? '' })}</span>}
                </div>
                {(j.status === 'uploading' || j.status === 'queued') && (
                  <button className="icon-btn" title={t('up.cancel')} onClick={() => uploads.cancel(j.id)}>
                    <Icon name="close" size={14} />
                  </button>
                )}
                {(j.status === 'error' || j.status === 'cancelled') && (
                  <button className="icon-btn" title={t('up.retry')} onClick={() => uploads.retry(j.id)}>
                    <Icon name="refresh" size={14} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
