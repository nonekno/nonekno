/** Tag input helpers: the fragment being typed and the suggestions for it. */

const lower = (s: string) => s.toLocaleLowerCase();

/** The input holds "a, b, partial": the part after the last comma is the one being typed. */
export function currentFragment(text: string): { before: string; fragment: string } {
  const i = text.lastIndexOf(',');
  return i < 0 ? { before: '', fragment: text.trim() } : { before: text.slice(0, i + 1), fragment: text.slice(i + 1).trim() };
}

/** Put a picked suggestion in place of the fragment being typed. */
export function replaceFragment(text: string, tag: string): string {
  const { before } = currentFragment(text);
  return before ? `${before} ${tag}` : tag;
}

/**
 * Tags from `all` that match what is being typed (case-insensitive): the one typed exactly
 * first, then those starting with it, then those containing it, each group in the order given.
 * Tags the item already has (`have`) and ones typed earlier in the same input are left out.
 * Nothing typed: no suggestions.
 */
export function suggestTags(all: readonly string[], text: string, have: readonly string[], limit = 8): string[] {
  const { fragment } = currentFragment(text);
  const q = lower(fragment.replace(/^#+/, ''));
  if (!q) return [];
  const skip = new Set([...have, ...text.split(',').slice(0, -1)].map((s) => lower(s.trim())));
  const exact: string[] = [];
  const starts: string[] = [];
  const contains: string[] = [];
  for (const tag of all) {
    const k = lower(tag);
    if (skip.has(k)) continue;
    if (k === q) exact.push(tag);
    else if (k.startsWith(q)) starts.push(tag);
    else if (k.includes(q)) contains.push(tag);
  }
  return [...exact, ...starts, ...contains].slice(0, limit);
}

/** "prefix:value" -> ["prefix", "value"]; plain tags -> null. */
export function splitTag(tag: string): [string, string] | null {
  const i = tag.indexOf(':');
  if (i <= 0 || i === tag.length - 1) return null;
  const k = tag.slice(0, i).trim();
  const v = tag.slice(i + 1).trim();
  return k && v ? [k, v] : null;
}

export interface TagGroup<T> {
  /** The prefix as first spelled ("site"). */
  prefix: string;
  /** Its tags, with the value after the prefix. */
  items: (T & { value: string })[];
}

/**
 * Plain tags, then "prefix:value" tags grouped by prefix (case-insensitive), groups in
 * alphabetical order, values in the order given (already alphabetical from allTags).
 */
export function groupTags<T extends { tag: string }>(list: readonly T[]): { plain: T[]; groups: TagGroup<T>[] } {
  const plain: T[] = [];
  const groups = new Map<string, TagGroup<T>>();
  for (const x of list) {
    const kv = splitTag(x.tag);
    if (!kv) {
      plain.push(x);
      continue;
    }
    const k = lower(kv[0]);
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { prefix: kv[0], items: [] }));
    g.items.push({ ...x, value: kv[1] });
  }
  const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
  return { plain, groups: [...groups.values()].sort((a, b) => collator.compare(a.prefix, b.prefix)) };
}
