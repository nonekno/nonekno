import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeEntries } from '../web/src/lib/merge.ts';

type E = { id: string; type: 'file' | 'folder'; name: string; parent: string | null };
const f = (id: string, name: string, parent: string | null = null): E => ({ id, type: 'file', name, parent });
const d = (id: string, name: string, parent: string | null = null): E => ({ id, type: 'folder', name, parent });
const rec = (...es: E[]) => Object.fromEntries(es.map((e) => [e.id, e]));
const baseOf = (r: Record<string, E>) => new Map(Object.entries(r).map(([k, v]) => [k, JSON.stringify(v)]));

test('both sides add files: both kept', () => {
  const base = rec(d('A', 'Docs'));
  const out = mergeEntries(baseOf(base), rec(d('A', 'Docs'), f('x', 'mine.txt', 'A')), rec(d('A', 'Docs'), f('y', 'theirs.txt', 'A')));
  assert.deepEqual(Object.keys(out).sort(), ['A', 'x', 'y']);
});

test('edits on different entries combine; same entry: ours wins', () => {
  const base = rec(f('a', 'a.txt'), f('b', 'b.txt'), f('c', 'c.txt'));
  const out = mergeEntries(baseOf(base), rec(f('a', 'A-ours.txt'), f('b', 'b.txt'), f('c', 'C-ours.txt')), rec(f('a', 'a.txt'), f('b', 'B-theirs.txt'), f('c', 'C-theirs.txt')));
  assert.equal(out.a.name, 'A-ours.txt');
  assert.equal(out.b.name, 'B-theirs.txt');
  assert.equal(out.c.name, 'C-ours.txt');
});

test('deletions win over edits, on either side', () => {
  const base = rec(f('a', 'a.txt'), f('b', 'b.txt'));
  const out = mergeEntries(baseOf(base), rec(f('b', 'b-renamed.txt')), rec(f('a', 'a-renamed.txt')));
  assert.deepEqual(out, {});
});

test('a deletion on one side, untouched on the other: deleted', () => {
  const base = rec(f('a', 'a.txt'), f('b', 'b.txt'));
  assert.deepEqual(Object.keys(mergeEntries(baseOf(base), rec(f('b', 'b.txt')), base)), ['b']);
  assert.deepEqual(Object.keys(mergeEntries(baseOf(base), base, rec(f('a', 'a.txt')))), ['a']);
});

test('a file added into a folder the other side deleted moves to the top level', () => {
  const base = rec(d('A', 'Docs'));
  const out = mergeEntries(baseOf(base), rec(d('A', 'Docs'), f('x', 'new.txt', 'A')), rec());
  assert.deepEqual(Object.keys(out), ['x']);
  assert.equal(out.x.parent, null);
});

test('nothing changed anywhere: same entries', () => {
  const base = rec(d('A', 'Docs'), f('x', 'x', 'A'));
  assert.deepEqual(mergeEntries(baseOf(base), base, base), base);
});
