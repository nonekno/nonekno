/** Minimal shape the merge needs (see Entry in vault.ts). */
interface MergeEntry {
  parent: string | null;
  type: 'file' | 'folder';
}

/**
 * Three-way merge of index entries, for two windows (or devices) editing one vault.
 * `base`: entries as last read from / written to storage (id -> JSON); `ours`: this
 * window's; `theirs`: what storage holds now. Per entry: a side that didn't change it
 * yields to the other; a deletion wins over an edit (the deleting side has already
 * removed the data); edits on both sides: ours wins. Entries left without a parent
 * folder move to the top level instead of disappearing.
 */
export function mergeEntries<E extends MergeEntry>(base: Map<string, string>, ours: Record<string, E>, theirs: Record<string, E>): Record<string, E> {
  const out: Record<string, E> = {};
  for (const id of new Set([...base.keys(), ...Object.keys(ours), ...Object.keys(theirs)])) {
    const b = base.get(id);
    const o = ours[id];
    const t = theirs[id];
    const os = o ? JSON.stringify(o) : undefined;
    const ts = t ? JSON.stringify(t) : undefined;
    const pick = os === b ? t : ts === b ? o : !o || !t ? undefined : o;
    if (pick) out[id] = pick;
  }
  for (const e of Object.values(out)) if (e.parent && out[e.parent]?.type !== 'folder') e.parent = null;
  return out;
}
