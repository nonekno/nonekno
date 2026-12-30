/**
 * Search phrase: "[tag1] [tag2] some words".
 * - [tags] in brackets: entries with tag1 OR tag2 (case-insensitive),
 * - ![*]: files without any tag (OR-ed with the [tags], like one more of them),
 * - remaining words: every word must appear in the name (case-insensitive).
 * Both parts combine with AND. Searches the whole vault.
 */
export interface Query {
  tags: string[];
  words: string[];
  /** ![*] in the phrase: files with no tags. */
  untagged: boolean;
}

/** The search token for "files without tags". */
export const UNTAGGED = '![*]';
const UNTAGGED_RE = /!\[\s*\*\s*\]/g;
/** [tag], but not the [*] of ![*]. */
const TAG_RE = /(?<!!)\[([^\]]*)\]/g;
const norm = (s: string) => s.toLocaleLowerCase();

export function parseQuery(raw: string): Query {
  const untagged = hasUntagged(raw);
  const q = raw.replace(UNTAGGED_RE, ' ');
  const tags: string[] = [];
  for (const m of q.matchAll(TAG_RE)) {
    const t = m[1].replace(/\s+/g, ' ').trim();
    if (t && !tags.some((x) => norm(x) === norm(t))) tags.push(t);
  }
  const words = q
    .replace(TAG_RE, ' ')
    .split(/\s+/)
    .filter(Boolean);
  return { tags, words, untagged };
}

export const isSearch = (q: Query) => q.untagged || q.tags.length > 0 || q.words.length > 0;

export const hasUntagged = (q: string) => q.search(UNTAGGED_RE) >= 0;

/** The "without tags" button: remove ![*] from the phrase if present, else put it at the start. */
export function toggleUntagged(q: string): string {
  if (hasUntagged(q)) return q.replace(UNTAGGED_RE, ' ').replace(/\s+/g, ' ').trim();
  return `${UNTAGGED} ${q.trim()}`.trim();
}

export function hasTag(q: string, tag: string): boolean {
  return parseQuery(q).tags.some((x) => norm(x) === norm(tag));
}

/** Clicking a tag: remove it from the phrase if present, else put "[tag]" at the start. */
export function toggleTag(q: string, tag: string): string {
  if (hasTag(q, tag)) {
    return q
      .replace(TAG_RE, (all, inner: string) => (norm(inner.replace(/\s+/g, ' ').trim()) === norm(tag) ? '' : all))
      .replace(/\s+/g, ' ')
      .trim();
  }
  return `[${tag}] ${q.trim()}`.trim();
}

/** `isFile`: only files count as "without tags" (folders rarely have any). */
export function matches(q: Query, name: string, tags: string[] | undefined, isFile = true): boolean {
  if (q.tags.length || q.untagged) {
    const have = new Set((tags ?? []).map(norm));
    const untagged = q.untagged && isFile && have.size === 0;
    if (!untagged && !q.tags.some((t) => have.has(norm(t)))) return false;
  }
  const n = norm(name);
  return q.words.every((w) => n.includes(norm(w)));
}
