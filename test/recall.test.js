import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, localGrade, pickBlanks, recordResult, termsMentioned, isDue, dueByPicture } from '../src/recall.js';

test('normalize drops case, accents, punctuation and filler words', () => {
  assert.equal(normalize('The Krebs-Cycle!'), 'krebs cycle');
  assert.equal(normalize('Café'), 'cafe');
});

test('localGrade: exact, slip, unsure, blank', () => {
  assert.equal(localGrade('Mitochondria', 'mitochondria'), 'right');
  assert.equal(localGrade('Mitochondria', 'mitocondria'), 'unsure', 'a slip is shown to the student, not waved through');
  assert.equal(localGrade('Electron transport chain', 'the ETC'), 'unsure');
  assert.equal(localGrade('ATP', ''), 'wrong');
});

test('localGrade never accepts a different answer that looks similar', () => {
  const pairs = [['hypertonic', 'hypotonic'], ['efferent', 'afferent'], ['adduction', 'abduction'], ['ileum', 'ilium'], ['1914', '1915'], ['26–28 ATP', '26-29 ATP'],
    ['NADH', 'NAD'], ['NAD⁺', 'NAD'], ['−2 ATP', '+2 ATP'], ['-2', '2'], ['10²', '102'], ['vitamin A', 'vitamin'], ['hepatitis A', 'hepatitis B'], ['> 5', '< 5'], ['3.5', '35'], ['Co', 'CO'], ['Ca²⁺', 'Ca']];
  for (const [e, g] of pairs) { assert.equal(localGrade(e, g), 'unsure', `${e} / ${g}`); assert.equal(localGrade(g, e), 'unsure', `${g} / ${e}`); }
});

test('localGrade accepts the same answer written differently', () => {
  for (const [e, g] of [['acetyl-CoA', 'acetyl coa'], ['The Krebs cycle', 'krebs cycle'], ['CO₂', 'co2'], ['Café', 'cafe'], ['26–28 ATP', '26-28 atp'], ['−2 ATP', '-2 atp'], ['10²', '10^2'], ['+', '+']]) assert.equal(localGrade(e, g), e === '+' ? 'unsure' : 'right', `${e} / ${g}`);
});

test('pickBlanks hides about half, at least two, missed labels first', () => {
  const labels = ['a', 'b', 'c', 'd', 'e', 'f'];
  const stats = { e: { right: 0, wrong: 2 }, a: { right: 5, wrong: 0 } };
  const picked = pickBlanks(labels, stats, () => 0);
  assert.equal(picked.length, 3);
  assert.ok(picked.includes(4), 'missed label e is hidden');
  assert.ok(!picked.includes(0), 'well-known label a is not');
  assert.deepEqual(pickBlanks(['x'], {}), [0]);
  assert.deepEqual(pickBlanks([], {}), []);
});

test('recordResult is immutable', () => {
  const s0 = {};
  const s1 = recordResult(s0, 'x', false, 5);
  assert.deepEqual(s0, {});
  assert.deepEqual(recordResult(s1, 'x', true, 9), { x: { right: 1, wrong: 1, box: 1, last: 9 } });
});

test('spaced review: right answers push a label out 1, 3, 7… days; a miss makes it due now', () => {
  const day = 86_400_000, t0 = Date.UTC(2026, 0, 1);
  let s = recordResult({}, 'x', true, t0);
  assert.equal(isDue(s.x, t0 + day - 1), false);
  assert.equal(isDue(s.x, t0 + day), true);
  s = recordResult(s, 'x', true, t0 + day);
  assert.equal(isDue(s.x, t0 + 3 * day), false);
  assert.equal(isDue(s.x, t0 + 4 * day), true);
  s = recordResult(s, 'x', false, t0 + 4 * day);
  assert.equal(isDue(s.x, t0 + 4 * day), true);
  assert.equal(isDue(undefined, t0), false, 'never practised is new, not due');
  const deck = { overview: { svg: '<svg/>' }, ideas: [{ id: 'i1', svg: '<svg/>' }, { id: 'i2', svg: '<svg/>' }], recall: { i2: s, i1: recordResult({}, 'y', true, t0 + 4 * day) } };
  assert.deepEqual(dueByPicture(deck, t0 + 4 * day), [{ key: 'i2', due: 1 }]);
  assert.deepEqual(pickBlanks(['a', 'b', 'c', 'x', 'e', 'f'], s, () => 0, t0 + 4 * day).includes(3), true);
});

test('termsMentioned finds key terms in an explanation, allowing small typos', () => {
  const r = termsMentioned(['Krebs cycle', 'oxaloacetate', 'ATP synthase'], 'The krebs cycle regenerates oxaloacetete each turn, two times per glucose.');
  assert.deepEqual(r.map((x) => x.said), [true, true, false]);
  assert.equal(termsMentioned(['2 turns'], 'it takes two turns')[0].said, true);
});
