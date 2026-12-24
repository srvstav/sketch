// Ready-made cards, so sketch is useful before anyone adds anything. The words are OpenStax's, unchanged (scripts/textbooks.mjs).
import { recordResult, isDue } from './recall.js';

const KEY = 'sketch:ready:v1';
const START = { slug: 'biology-2e', ch: 4 };
const cache = new Map();
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { return {}; } };
const save = (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private window: progress lasts until it closes */ } };

const json = async (file) => {
  if (!cache.has(file)) {
    cache.set(file, fetch(`ready/${file}.json`).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }).catch((err) => { cache.delete(file); throw err; }));
  }
  return cache.get(file);
};

/** Cards that work as a question: the definition must not say its own answer. */
export const playable = (cards) => cards.filter(([term, meaning]) => {
  const said = meaning.toLowerCase(), name = term.toLowerCase().replace(/\s*\([^)]*\)/g, '');
  // "(plural = flagella)" gives away flagellum, so for single words the ending doesn't count.
  const stem = /\s/.test(name) ? name.replace(/s$/, '') : name.length > 6 ? name.slice(0, -2) : name.replace(/s$/, '');
  return !said.includes(stem) && !/\b(?:plural|singular)\b/.test(said);
});

/** Missed or due cards first (but not straight away again), then new ones. null = nothing left for today. */
export function nextCard(cards, stats, recent = [], random = Math.random, now = Date.now()) {
  const due = cards.filter(([t]) => stats[t] && isDue(stats[t], now));
  const fresh = cards.filter(([t]) => !stats[t]);
  const rested = due.filter(([t]) => !recent.includes(t));
  const from = rested.length ? rested : fresh.length ? fresh : due;
  return from.length ? from[Math.floor(random() * from.length)] : null;
}

/** A chapter as notes, so it opens as a normal deck. */
export const chapterNotes = (chapter) => `# ${chapter.title}\n${chapter.cards.map(([t, m]) => `- **${t}**: ${m}`).join('\n')}\n`;

export const pageOf = (book, chapter) => `https://openstax.org/books/${book.site}/pages/${chapter.n}-key-terms`;

/** The card on the opening screen. `openChapter(notes, about)` opens the whole chapter as a deck. */
export function readyCard({ h, openChapter }) {
  const root = h('section', { class: 'ready', 'aria-label': 'Practice cards' });
  let saved = load(), books, book, chapter, card, shown = false, recent = [];
  const id = () => `${book.slug}/${chapter.n}`;
  const stats = () => saved.stats?.[id()] ?? {};

  async function open(slug, n) {
    book = await json(slug);
    chapter = book.chapters.find((c) => c.n === n) ?? book.chapters[0];
    saved = { ...saved, pick: { slug, ch: chapter.n } };
    save(saved);
    recent = [];
    deal();
  }

  function deal(focus) {
    card = nextCard(playable(chapter.cards), stats(), recent);
    shown = false;
    draw(focus);
  }

  function mark(knew) {
    saved = { ...saved, stats: { ...saved.stats, [id()]: recordResult(stats(), card[0], knew) } };
    save(saved);
    recent = [...recent, card[0]].slice(-3);
    deal(true);
  }

  function draw(focus = false) {
    const cards = playable(chapter.cards), known = cards.filter(([t]) => (stats()[t]?.box ?? 0) > 0).length;
    const following = book.chapters[book.chapters.indexOf(chapter) + 1];
    const main = card
      ? shown
        ? h('div', { class: 'acts' }, h('button', { class: 'primary', text: 'I knew it', onclick: () => mark(true) }), h('button', { class: 'ghost', text: 'Not yet', onclick: () => mark(false) }))
        : h('div', { class: 'acts' }, h('button', { class: 'primary', text: 'Show answer', onclick: () => { shown = true; draw(true); } }))
      : h('div', { class: 'acts' }, following ? h('button', { class: 'primary', text: `Next: ${following.title}`, onclick: () => open(book.slug, following.n) }) : '');
    root.replaceChildren(
      h('div', { class: 'subjects', role: 'group', 'aria-label': 'Subject' }, books.map((b) => h('button', { class: 'subject', 'aria-pressed': String(b.slug === book.slug), text: b.subject, onclick: () => b.slug !== book.slug && go(b.slug) }))),
      h('label', { class: 'chapter' }, h('span', { text: 'Chapter' }),
        h('select', { onchange: (e) => open(book.slug, Number(e.target.value)) }, book.chapters.map((c) => h('option', { value: c.n, selected: c === chapter, text: `${c.n}. ${c.title}` })))),
      h('div', { class: 'flash' },
        card ? [h('h1', { text: 'What is this called?' }), h('p', { class: 'meaning', text: card[1] }), h('p', { class: `term ${shown ? '' : 'covered'}`, 'aria-live': 'polite', text: shown ? card[0] : '', onclick: () => { if (!shown) { shown = true; draw(true); } } })]
          : [h('h1', { text: 'Done for today' }), h('p', { class: 'meaning', text: `You have been through all ${cards.length} cards in this chapter. They come back when it’s time to review.` })],
        main),
      h('div', { class: 'under' },
        h('span', { text: `${known} of ${cards.length} known` }),
        h('button', { class: 'linkish', text: 'See the whole chapter', onclick: () => openChapter(chapterNotes(chapter), { name: `OpenStax ${book.book}`, url: pageOf(book, chapter) }) })),
      h('p', { class: 'credit' }, 'Word for word from ', h('a', { href: pageOf(book, chapter), target: '_blank', rel: 'noopener noreferrer', text: `OpenStax ${book.book}, chapter ${chapter.n}` }),
        ', a free textbook. ', h('a', { href: 'https://creativecommons.org/licenses/by/4.0/', target: '_blank', rel: 'noopener noreferrer', text: 'CC BY 4.0' })));
    if (focus) root.querySelector('.acts button')?.focus({ preventScroll: true });
  }

  const fail = () => root.replaceChildren(h('div', { class: 'flash' }, h('h1', { text: 'The ready-made cards didn’t load' }), h('p', { text: 'Check your connection and reload. Your own notes still work.' })));
  const go = (slug, n) => open(slug, n).catch(fail);
  json('index').then((list) => { books = list; const p = saved.pick; return books.some((b) => b.slug === p?.slug) ? open(p.slug, p.ch) : open(START.slug, START.ch); }).catch(fail);
  return root;
}
