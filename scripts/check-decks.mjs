// Run node scripts/check-decks.mjs after rebuilding or editing bundled cards.
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const read = slug => JSON.parse(readFileSync(new URL('../ready/' + slug + '.json', import.meta.url)))
const seen = new Set()
let total = 0
for (const entry of read('index')) {
  const {slug, subject, chapters, cards} = entry
  assert.ok(!seen.has(slug), 'Repeated slug ' + slug)
  seen.add(slug)
  const deck = read(slug)
  assert.equal(deck.slug, slug)
  assert.equal(deck.subject, subject)
  assert.equal(deck.chapters.length, chapters, slug)
  const pairs = deck.chapters.flatMap(c => c.cards)
  assert.equal(pairs.length, cards, slug)
  for (const pair of pairs) {
    assert.ok(Array.isArray(pair) && pair.length === 2 && pair.every(s => typeof s === 'string' && s.trim()), 'Incomplete pair in ' + slug)
  }
  total += pairs.length
}
assert.ok(total, 'No bundled cards')
console.log(total, 'cards across', seen.size, 'subjects')
