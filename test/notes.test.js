import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DOMParser } from 'linkedom';
import { cleanSvg, blankOut } from '../src/svg.js';
import { deckFromNotes, parseNotes, sentences, plain, isCopied } from '../src/notes.js';
import { linesFrom, joinPages, looksGarbled } from '../src/pdf-text.js';
import { NOTES } from './fixtures/notes.js';

const deps = { clean: (s) => cleanSvg(s, { DOMParser }), DOMParser };
const make = (s) => deckFromNotes(s, deps);
const facts = (svg) => [...new DOMParser().parseFromString(svg, 'image/svg+xml').getElementsByTagName('g')].filter((g) => g.getAttribute('class') === 'fact').map((g) => g.textContent);

// Written separately from src/notes.js on purpose: a promise checked by its own code proves little.
const letters = (s) => s.normalize('NFC').replace(/-{1,2}>/g, '').replace(/[^\p{L}\p{M}\p{N}+−±√²³⁺⁻₀-₉<>=%£⇌]/gu, '');
const withoutListMarks = (s) => s.split('\n').map((l) => l.replace(/^\s*(?:\d{1,3}[.)])\s+(?=\S)/, '')).join('\n');
function promise(source, name, width = 900) {
  const deck = deckFromNotes(source, { ...deps, width });
  const src = letters(withoutListMarks(source));
  for (const idea of deck.ideas) for (const f of facts(idea.svg)) assert.ok(src.includes(letters(f)), `${name}: not in the notes: ${f}`);
  const shown = letters([deck.title, ...deck.ideas.flatMap((i) => [i.title, i.svg.replace(/<[^>]+>/g, ' ').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll('&quot;', '"')]), ...deck.coverage.left].join(' '));
  for (const line of withoutListMarks(source).split('\n')) for (const w of line.split(/[\s|]+/).map(letters).filter((x) => x.length > 1)) assert.ok(shown.includes(w), `${name}: lost without saying so: ${w} (${line.trim().slice(0, 60)})`);
  return deck;
}

for (const [name, source] of Object.entries(NOTES)) test(`keeps its promise on ${name} notes`, () => { promise(source, name); promise(source, `${name} on a phone`, 560); });
test('keeps its promise on the example, with nothing left out', () => {
  const deck = promise(readFileSync(new URL('../examples/cellular-respiration/notes.md', import.meta.url), 'utf8'), 'example');
  assert.deepEqual(deck.coverage.left, []);
  assert.ok(deck.ideas.every((i) => i.recall.length));
});

test('keeps its promise on 1500 scrambled notes', () => {
  let seed = 7;
  const rnd = (n) => { // mulberry32: repeatable, and long enough not to repeat itself
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
  const unique = new Set();
  const lines = Object.values(NOTES).filter((n) => n.length < 900).join('\n').split('\n').filter((l) => !/^(```|\|)/.test(l.trim()));
  for (let i = 0; i < 1500; i++) {
    const s = Array.from({ length: 2 + rnd(14) }, () => ['', '', '- ', '  - ', '1. ', '## '][rnd(6)] + lines[rnd(lines.length)] + (rnd(4) ? '' : '\n')).join('\n');
    unique.add(s);
    promise(s, `scramble ${i}: ${JSON.stringify(s.slice(0, 300))}`);
  }
  assert.ok(unique.size > 1400, `only ${unique.size} different notes`);
});

test('the check itself catches a changed, missing or moved word', () => {
  const src = 'Animal cells swell; plant cells do not burst.';
  assert.ok(isCopied('plant cells do not burst.', src));
  for (const bad of ['plant cells do burst.', 'plant cells do not swell.', 'cells plant do not burst.', '']) assert.ok(!isCopied(bad, src), bad);
});

test('a sub-point always keeps its parent, and same-named headings keep their topic', () => {
  const deck = make(NOTES.nested);
  const [asthma, diabetes] = deck.ideas;
  assert.match(asthma.core, /Relievers: Salbutamol/);
  assert.match(asthma.svg, />Asthma</);
  assert.match(diabetes.svg, />Diabetes</);
  const many = make(`# Drugs\n- Never give together:\n${Array.from({ length: 25 }, (_, i) => `  - drug number ${i}`).join('\n')}`);
  for (const i of many.ideas) if (/drug number/.test(i.core)) assert.match(i.core, /Never give together:/);
});

test('sentences that lean on the one before stay with it; abbreviations do not split', () => {
  const cut = (t) => sentences(t).map(([a, b]) => t.slice(a, b).trim());
  assert.deepEqual(cut('Osmosis moves water. It does not need energy. Diffusion moves solutes.'), ['Osmosis moves water. It does not need energy.', 'Diffusion moves solutes.']);
  assert.deepEqual(cut('E. coli is Gram-negative, e.g. Fig. 3 shows it. Dr. Smith agrees.'), ['E. coli is Gram-negative, e.g. Fig. 3 shows it.', 'Dr. Smith agrees.']);
});

test('separate lines are never run together into a new claim', () => {
  const lines = (t) => make(t).ideas.flatMap((i) => facts(i.svg));
  const apart = (a, b) => { const all = lines(`# X\n${a}\n${b}\n`); assert.ok(!all.some((l) => letters(l).includes(letters(a).slice(-6) + letters(b).slice(0, 6))), `joined: ${all.join(' | ')}`); };
  apart('Light → chlorophyll → electron transport chain → ATP → Calvin cycle → glucose', 'N2 + 3H2 ⇌ 2NH3 is reversible');
  apart('insulin lowers blood glucose by moving it into muscle cells', 'glucagon raises blood glucose by breaking down liver glycogen');
  apart('Aspirin is given in the first hours of a heart attack', 'Haemorrhagic stroke is treated without it');
  apart('insulin lowers glucose', 'glucagon raises glucose');
});

test('two short facts in a row do not become a title and its text', () => {
  for (const t of ['Hypotonic: cells swell\nHypertonic: cells do not swell', 'Veins carry blood to the heart\nArteries carry blood away']) {
    const [i] = make(`# X\nIntro line here.\n\n${t}\n`).ideas;
    assert.equal(i.title, 'X');
    for (const l of t.split('\n')) assert.ok(facts(i.svg).map(letters).includes(letters(l)), l);
  }
  assert.equal(make('Osmosis\nOsmosis is the net movement of water.').ideas[0].title, 'Osmosis');
});

test('plain lines under "…:" keep that line above them', () => {
  const [i] = make('# Drugs\nGive early. Never give these together:\nWarfarin\nAspirin\n\nParacetamol is fine.').ideas;
  assert.equal((i.svg.match(/<circle[^>]*r="4.5"/g) ?? []).length, 2);
  assert.ok(i.questions.filter((q) => /Warfarin|Aspirin/.test(q.answer)).every((q) => q.q.includes('Never give these together:')));
});

test('a line that could be read two ways is copied, not drawn as a chain', () => {
  const boxes = (t) => (make(`# X\n${t}\n`).ideas[0].svg.match(/rx="12"/g) ?? []).length;
  assert.equal(boxes('A → B → C'), 3);
  for (const t of ['Na⁺ in → depolarisation, K⁺ out → repolarisation', 'glucose (6C → 2 × 3C) splits', 'A → B. C → D', 'A → B and C → D', 'N₂ → N ⇌ M']) assert.equal(boxes(t), 0, t);
});

test('arrows are drawn only where the notes have one', () => {
  const arrows = (d) => d.ideas.reduce((n, i) => n + (i.svg.match(/stroke-width="3.5"/g) ?? []).length, 0);
  assert.equal(arrows(make(NOTES.history)), 0, 'a numbered list is not a process');
  assert.equal(arrows(make('X\na -> b → c\n')), 2);
});

test('hidden terms leave the picture, and gap questions do not show their answer', () => {
  const deck = make(NOTES.plain);
  for (const i of deck.ideas) {
    const hidden = blankOut(i.svg, i.recall.map((_, n) => n), { DOMParser });
    assert.equal((hidden.match(/data-recall/g) ?? []).length, i.recall.length);
    assert.ok(!/textLength[^>]*data-recall|data-recall[^>]*textLength/.test(hidden));
    for (const q of i.questions) { assert.ok(q.q.includes('_____') && i.core.includes(q.answer)); assert.ok(!q.q.toLowerCase().includes(q.answer.toLowerCase())); }
  }
});

test('markdown marks go, everything else stays', () => {
  assert.equal(plain('**Net** gain is *two* [ATP](http://x.y)').text, 'Net gain is two ATP');
  assert.equal(plain('2*3*4, 2**3, __init__, a_1').text, '2*3*4, 2**3, __init__, a_1');
});

test('two facts on neighbouring lines stay two facts; a wrapped sentence stays one', () => {
  const lines = (t) => make(t).ideas.flatMap((i) => facts(i.svg));
  assert.deepEqual(lines('# X\nInsulin lowers glucose\nGlucagon raises glucose\n'), ['Insulin lowers glucose', 'Glucagon raises glucose']);
  assert.equal(lines(`# X\n${NOTES.wrapped}`)[0], 'The mitral valve lies between the left atrium and the left ventricle. It has two cusps, unlike the tri-cuspid valve, which has three.');
});

test('an unreadable character leaves out its whole point, says so, and spoils nothing else', () => {
  const d = make('# X\n- Dose is \u0002 mg\n  - never double it\n- Water is wet\n\nThe rate does\nnot \uE001 rise.\nOther fact.');
  assert.ok(!/Dose|double|rate/.test(d.ideas.map((i) => i.core).join()));
  assert.match(d.ideas.map((i) => i.core).join(), /Water is wet/);
  assert.match(d.coverage.left.join('|'), /Dose is □ mg\|never double it/);
  assert.match(d.coverage.left.join('|'), /The rate does/);
});

test('empty notes make no pictures; same notes make the same pictures', () => {
  assert.equal(make(NOTES.empty).ideas.length, 0);
  assert.deepEqual(make(NOTES.plain).ideas, make(NOTES.plain).ideas);
  assert.equal(parseNotes('').sections.length, 0);
});

const it = (str, x, y, size = 10, width = str.length * 5) => ({ str, width, transform: [size, 0, 0, size, x, y] });
test('PDF text: subscripts stay on the line, columns are not mixed, page numbers go', () => {
  assert.deepEqual(linesFrom([it('CO', 0, 100, 10, 12), it('2', 12, 97, 6, 4), it(' leaves', 16, 100)]).map((l) => l.text), ['CO₂ leaves']);
  const line = (...parts) => linesFrom(parts).map((l) => l.text);
  assert.deepEqual(line(it('10', 0, 100, 10, 10), it('2', 10, 104, 7, 4), it(' cells', 14, 100)), ['10² cells']);
  assert.deepEqual(line(it('6.6 × 10', 0, 100, 10, 40), it('−34', 40, 104, 7, 12)), ['6.6 × 10⁻³⁴']);
  assert.deepEqual(line(it('e', 0, 100, 10, 5), it('kt', 5, 104, 7, 8)), ['e^(kt)']);
  assert.deepEqual(line(it('Aspirin', 0, 100, 10, 35), it('75 mg', 150, 100, 10, 25), it('300 mg', 250, 100, 10, 30)), ['| Aspirin | 75 mg | 300 mg |']);
  assert.deepEqual(linesFrom([{ str: 'sideways', width: 40, transform: [0, 10, -10, 0, 5, 5] }]), []);
  assert.equal(joinPages([linesFrom([it('We learn-', 0, 100), it('ing by low-', 0, 88), it('ering it. Learning is slow.', 0, 76)])]), 'We learning\nby low-\nering it. Learning is slow.');
  assert.deepEqual(linesFrom([it('left one', 0, 100), it('left two', 0, 88), it('right one', 300, 100), it('right two', 300, 88)]).map((l) => l.text), ['left one', 'left two', 'right one', 'right two']);
  const pages = [1, 2, 3].map((n) => [it('Bio 101', 0, 300), it(`Topic ${n}`, 0, 280, 20), it('Body text that is long enough.', 0, 250), it(String(n), 0, 10)]).map(linesFrom);
  const text = joinPages(pages);
  assert.match(text, /^## Topic 1\nBody text/);
  assert.ok(!/Bio 101|\n3$/.test(text));
  assert.ok(linesFrom([it('s', 50, 107, 10, 5), it('v =', 20, 100, 10, 20), it('t', 50, 93, 10, 5)]).every((l) => l.text.endsWith('⍰')), 'a fraction is marked');
  assert.match(line(it('Speed is ', 0, 100, 10, 40), it('s', 40, 104, 7, 4), it('t', 40, 96.5, 7, 4), it(' always', 44, 100))[0], /⍰$/, 'an inline fraction is marked');
  assert.match(line(it('F = k', 0, 100, 10, 25), it('q', 25, 104, 7, 4), it('r', 25, 96.5, 7, 4))[0], /⍰$/);
  assert.deepEqual(line(it('SO', 0, 100, 10, 14), it('4', 14, 97.6, 7, 4), it('2−', 14, 104, 7, 8), it(' ions', 22, 100)), ['SO₄²⁻ ions']);
  assert.ok(!joinPages([linesFrom([it('One line of text here', 0, 100), it('and the next one below', 0, 88)])]).includes('⍰'), 'ordinary lines are not');
  assert.equal(joinPages([linesFrom([it('This drug does', 0, 20)]), linesFrom([it('not cure asthma.', 0, 300)])]), 'This drug does\nnot cure asthma.');
  assert.ok(looksGarbled('\uE001\uE002\uE003\uE004\uE005 a'));
  assert.ok(!looksGarbled('Normal text, with 3 numbers.'));
});
