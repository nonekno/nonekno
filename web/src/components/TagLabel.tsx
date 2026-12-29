/** "prefix:value" -> ["prefix", "value"]; plain tags -> null. */
export function splitTag(tag: string): [string, string] | null {
  const i = tag.indexOf(':');
  if (i <= 0 || i === tag.length - 1) return null;
  const k = tag.slice(0, i).trim();
  const v = tag.slice(i + 1).trim();
  return k && v ? [k, v] : null;
}

/** Tag text; "prefix:value" tags show the prefix plainly and the value as its own pill. */
export function TagLabel({ tag }: { tag: string }) {
  const kv = splitTag(tag);
  if (!kv) return <>{tag}</>;
  return (
    <>
      <span className="tag-k">{kv[0]}</span>
      <span className="tag-v">{kv[1]}</span>
    </>
  );
}
