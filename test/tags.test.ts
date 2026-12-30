import { test } from 'node:test';
import assert from 'node:assert/strict';
import { currentFragment, groupTags, replaceFragment, suggestTags } from '../web/src/lib/tags.ts';

const all = ['praca', 'site:google', 'site:onet', 'site:onet.pl', 'Wakacje', 'zdjęcia', 'komputer'];

test('tag suggestions follow what is typed', () => {
  assert.deepEqual(suggestTags(all, 'site:one', []), ['site:onet', 'site:onet.pl']);
  assert.deepEqual(suggestTags(all, 'SITE:', []), ['site:google', 'site:onet', 'site:onet.pl']);
  // prefix matches first, then matches inside
  assert.deepEqual(suggestTags(all, 'p', []), ['praca', 'site:onet.pl', 'komputer']);
  assert.deepEqual(suggestTags(all, 'wak', []), ['Wakacje']);
  assert.deepEqual(suggestTags(all, '#wak', []), ['Wakacje']);
  assert.deepEqual(suggestTags(all, '', []), []);
  assert.deepEqual(suggestTags(all, '  ', []), []);
  // already on the item, typed earlier in the input, or typed exactly: not suggested
  assert.deepEqual(suggestTags(all, 'site:one', ['SITE:ONET']), ['site:onet.pl']);
  assert.deepEqual(suggestTags(all, 'site:onet, site:o', []), ['site:onet.pl']);
  assert.deepEqual(suggestTags(all, 'site:onet', []), ['site:onet', 'site:onet.pl']); // typed exactly: stays, first
  assert.deepEqual(suggestTags(all, 'WAKACJE', []), ['Wakacje']);
  assert.deepEqual(suggestTags(all, 'a', [], 2).length, 2);
});

test('the fragment after the last comma is replaced by a picked tag', () => {
  assert.deepEqual(currentFragment('praca, sit'), { before: 'praca,', fragment: 'sit' });
  assert.deepEqual(currentFragment(' sit '), { before: '', fragment: 'sit' });
  assert.equal(replaceFragment('sit', 'site:onet'), 'site:onet');
  assert.equal(replaceFragment('praca, sit', 'site:onet'), 'praca, site:onet');
  assert.equal(replaceFragment('praca,', 'Wakacje'), 'praca, Wakacje');
});

test('prefix:value tags are grouped under their prefix', () => {
  const list = ['news', 'site:onet', 'Site:wp', 'sport', 'a:b', 'odd:', ':x'].map((tag) => ({ tag, count: 1 }));
  const { plain, groups } = groupTags(list);
  assert.deepEqual(plain.map((x) => x.tag), ['news', 'sport', 'odd:', ':x']);
  assert.deepEqual(
    groups.map((g) => [g.prefix, g.items.map((x) => [x.tag, x.value])]),
    [
      ['a', [['a:b', 'b']]],
      ['site', [['site:onet', 'onet'], ['Site:wp', 'wp']]],
    ],
  );
});
