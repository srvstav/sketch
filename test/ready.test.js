import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DOMParser } from 'linkedom';
import { cleanSvg } from '../src/svg.js';
import { deckFromNotes } from '../src/notes.js';
import { playable, nextCard, chapterNotes } from '../src/ready.js';
import { recordResult } from '../src/recall.js';

const read = (f) => JSON.parse(readFileSync(new URL(`../ready/${f}.json`, import.meta.url), 'utf8'));
const books = read('index').map((b) => read(b.slug));

test('every ready-made card is clean text with a licence and a source', () => {
  for (const b of books) {
    assert.equal(b.licence, 'CC BY 4.0');
    assert.match(b.commit, /^https:\/\/github\.com\/openstax\/[\w-]+\/tree\/[0-9a-f]{40}$/);
    for (const c of b.chapters) {
      assert.ok(playable(c.cards).length >= 3, `${b.slug} ${c.n}`);
      for (const [t, m] of c.cards) assert.ok(t && m && !/<\/?[a-z]|&\w+;|\uFFFD|⍰/.test(t + m), `${b.slug} ${c.n}: ${t}`);
    }
  }
});

test('every chapter opens as a deck with nothing lost', () => {
  for (const b of books) for (const c of b.chapters) {
    const d = deckFromNotes(chapterNotes(c), { clean: (s) => cleanSvg(s, { DOMParser }), DOMParser });
    assert.deepEqual(d.coverage.left, [], `${b.slug} ${c.n}`);
    const all = d.ideas.map((i) => i.core).join(' ').replace(/\s/g, '');
    for (const [t, m] of c.cards) assert.ok(all.includes(`${t}: ${m}`.replace(/\s/g, '')), `${b.slug} ${c.n}: ${t}`);
  }
});

test('a definition that says its own answer is not asked', () => {
  assert.deepEqual(playable([['atom', 'smallest unit'], ['active transport', 'form of active transport'], ['genes', 'a gene is'], ['cell (animal)', 'a cell with'], ['flagellum', '(plural = flagella) long structure'], ['cilium', '(plural = cilia) short structure']]).map(([t]) => t), ['atom']);
});

test('missed cards come back soon but not at once; known ones wait', () => {
  const cards = [['a', '1'], ['b', '2'], ['c', '3']], t = 1e12;
  let s = recordResult({}, 'a', false, t);
  assert.notEqual(nextCard(cards, s, ['a'], () => 0, t)[0], 'a');
  assert.equal(nextCard(cards, s, [], () => 0, t)[0], 'a');
  for (const k of ['a', 'b', 'c']) s = recordResult(s, k, true, t);
  assert.equal(nextCard(cards, s, [], () => 0, t), null);
  assert.ok(nextCard(cards, s, [], () => 0, t + 2 * 86_400_000));
});
