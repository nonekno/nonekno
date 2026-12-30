import { splitTag } from '../lib/tags';
export { splitTag };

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
