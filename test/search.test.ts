import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSearch, matches, parseQuery, toggleTag, toggleUntagged } from '../web/src/lib/search.ts';

test('search phrase: [tags] OR, words AND', () => {
  assert.deepEqual(parseQuery('[Work] [home]  report 2025'), { tags: ['Work', 'home'], words: ['report', '2025'], untagged: false });
  assert.deepEqual(parseQuery('[a] [A] [ ]'), { tags: ['a'], words: [], untagged: false });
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

test('![*]: files without tags, OR-ed with [tags]', () => {
  assert.deepEqual(parseQuery('![*] raport'), { tags: [], words: ['raport'], untagged: true });
  assert.deepEqual(parseQuery('[praca] ![ * ]'), { tags: ['praca'], words: [], untagged: true });
  assert.equal(isSearch(parseQuery('![*]')), true);
  const q = parseQuery('![*]');
  assert.equal(matches(q, 'a.txt', undefined), true);
  assert.equal(matches(q, 'a.txt', []), true);
  assert.equal(matches(q, 'a.txt', ['praca']), false);
  assert.equal(matches(q, 'Folder', undefined, false), false); // folders don't count
  const q2 = parseQuery('[praca] ![*]');
  assert.equal(matches(q2, 'a.txt', ['praca']), true);
  assert.equal(matches(q2, 'a.txt', undefined), true);
  assert.equal(matches(q2, 'a.txt', ['dom']), false);
  assert.equal(matches(parseQuery('![*] rap'), 'notatka.txt', undefined), false);
  assert.equal(matches(parseQuery('![*] rap'), 'raport.pdf', undefined), true);
});

test('the No tags button toggles ![*] at the start of the phrase', () => {
  assert.equal(toggleUntagged(''), '![*]');
  assert.equal(toggleUntagged('[praca] raport'), '![*] [praca] raport');
  assert.equal(toggleUntagged('![*] [praca] raport'), '[praca] raport');
  assert.equal(toggleUntagged('[praca] ![*]'), '[praca]');
  // clicking a tag leaves ![*] alone
  assert.equal(toggleTag('![*] [praca]', 'praca'), '![*]');
  assert.equal(toggleTag('![*]', 'dom'), '[dom] ![*]');
});
