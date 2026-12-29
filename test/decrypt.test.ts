import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { planPaths, safeName } from '../tools/decrypt.ts';

const e = (id: string, type: 'file' | 'folder', name: string, parent: string | null, mtime = 1) => ({ id, type, name, parent, mtime });

test('safeName: valid on every OS', () => {
  assert.equal(safeName('a:b*c?.txt'), 'a_b_c_.txt');
  assert.equal(safeName('trailing. '), 'trailing');
  assert.equal(safeName('CON'), '_CON');
  assert.equal(safeName('nul.txt'), '_nul.txt');
  assert.equal(safeName('..'), '_');
  assert.equal(safeName('zażółć gęślą.mp4'), 'zażółć gęślą.mp4');
});

test('planPaths: nesting, collisions (case too), orphans', () => {
  const entries = Object.fromEntries(
    [
      e('f1', 'folder', 'Photos', null),
      e('f2', 'folder', '2024', 'f1'),
      e('a', 'file', 'img.jpg', 'f2', 1),
      e('b', 'file', 'IMG.jpg', 'f2', 2),
      e('c', 'file', 'img.jpg', 'f2', 3),
      e('d', 'file', 'note:1.txt', null),
      e('o', 'file', 'lost.txt', 'gone'),
      e('f3', 'folder', 'photos', null, 5),
    ].map((x) => [x.id, x]),
  );
  const p = planPaths(entries);
  assert.equal(p.get('a'), path.join('Photos', '2024', 'img.jpg'));
  assert.equal(p.get('b'), path.join('Photos', '2024', 'IMG (2).jpg'));
  assert.equal(p.get('c'), path.join('Photos', '2024', 'img (3).jpg'));
  assert.equal(p.get('d'), 'note_1.txt');
  assert.equal(p.get('o'), 'lost.txt');
  assert.equal(p.get('f3'), 'photos (2)');
  assert.equal(p.size, 8);
});

test('planPaths: a parent cycle does not loop forever', () => {
  const entries = { x: e('x', 'folder', 'X', 'y'), y: e('y', 'folder', 'Y', 'x') };
  const p = planPaths(entries);
  assert.equal(p.size, 2, 'nothing lost');
  assert.ok([...p.values()].some((v) => !v.includes(path.sep)), 'one of them at the top level');
});
