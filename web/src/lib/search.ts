/**
 * Search phrase: "[tag1] [tag2] some words".
 * - [tags] in brackets: entries with tag1 OR tag2 (case-insensitive),
 * - remaining words: every word must appear in the name (case-insensitive).
 * Both parts combine with AND. Searches the whole vault.
 */
export interface Query {
  tags: string[];
  words: string[];
}

const TAG_RE = /\[([^\]]*)\]/g;
const norm = (s: string) => s.toLocaleLowerCase();

export function parseQuery(q: string): Query {
  const tags: string[] = [];
  for (const m of q.matchAll(TAG_RE)) {
    const t = m[1].replace(/\s+/g, ' ').trim();
    if (t && !tags.some((x) => norm(x) === norm(t))) tags.push(t);
  }
  const words = q
    .replace(TAG_RE, ' ')
    .split(/\s+/)
    .filter(Boolean);
  return { tags, words };
}

export const isSearch = (q: Query) => q.tags.length > 0 || q.words.length > 0;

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

export function matches(q: Query, name: string, tags: string[] | undefined): boolean {
  if (q.tags.length) {
    const have = new Set((tags ?? []).map(norm));
    if (!q.tags.some((t) => have.has(norm(t)))) return false;
  }
  const n = norm(name);
  return q.words.every((w) => n.includes(norm(w)));
}
