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
 * Tags from `all` that match what is being typed (case-insensitive): those starting with it
 * first, then those containing it, each group in the order given. Tags the item already has
 * (`have`) and ones typed earlier in the same input are left out. Nothing typed: no suggestions.
 */
export function suggestTags(all: readonly string[], text: string, have: readonly string[], limit = 8): string[] {
  const { fragment } = currentFragment(text);
  const q = lower(fragment.replace(/^#+/, ''));
  if (!q) return [];
  const skip = new Set([...have, ...text.split(',').slice(0, -1)].map((s) => lower(s.trim())));
  const starts: string[] = [];
  const contains: string[] = [];
  for (const tag of all) {
    const k = lower(tag);
    if (skip.has(k) || k === q) continue;
    if (k.startsWith(q)) starts.push(tag);
    else if (k.includes(q)) contains.push(tag);
  }
  return [...starts, ...contains].slice(0, limit);
}
