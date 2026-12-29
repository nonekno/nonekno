import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matches, parseQuery, toggleTag } from '../web/src/lib/search.ts';

test('search phrase: [tags] OR, words AND', () => {
  assert.deepEqual(parseQuery('[Work] [home]  report 2025'), { tags: ['Work', 'home'], words: ['report', '2025'] });
  assert.deepEqual(parseQuery('[a] [A] [ ]'), { tags: ['a'], words: [] });
  const q = parseQuery('[praca] [dom]');
  assert.equal(matches(q, 'x', ['Praca']), true);
  assert.equal(matches(q, 'x', ['dom', 'inne']), true);
  assert.equal(matches(q, 'x', ['inne']), false);
  assert.equal(matches(q, 'x', undefined), false);
  const q2 = parseQuery('[praca] raport');
  assert.equal(matches(q2, 'Raport roczny.pdf', ['praca']), true);
  assert.equal(matches(q2, 'notatka.txt', ['praca']), false);
  assert.equal(matches(parseQuery('rap roc'), 'Raport roczny.pdf', undefined), true);
});

test('clicking a tag toggles it at the start of the phrase', () => {
  assert.equal(toggleTag('', 'praca'), '[praca]');
  assert.equal(toggleTag('raport', 'praca'), '[praca] raport');
  assert.equal(toggleTag('[praca] raport', 'dom'), '[dom] [praca] raport');
  assert.equal(toggleTag('[dom] [Praca] raport', 'praca'), '[dom] raport');
  assert.equal(toggleTag('[praca]', 'PRACA'), '');
});
