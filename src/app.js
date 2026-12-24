// UI controller. Three views: home (drop material + library), run (live progress), deck (study).
import { sourceBlocks, SketchError } from './llm.js';
import { createModel, providerFor, modelFor, MODELS, PROVIDER_NAMES } from './model.js';
import { sketch, DEFAULTS } from './pipeline.js';
import { cleanSvg, blankOut, blankMark } from './svg.js';
import { pickBlanks, localGrade, recordResult, termsMentioned, dueByPicture } from './recall.js';
import { RECALL_SCHEMA, recallTask, EXPLAIN_SCHEMA, explainTask } from './prompts.js';
import { readFiles } from './files.js';
import { deckFromNotes } from './notes.js';
import { readyCard } from './ready.js';
import * as store from './store.js';
import { svgUrl, rasterize, download, pngBlob, findLayoutIssues } from './render.js';
import { deckToHtml, deckToJson, deckFromJson, slug } from './export.js';

const SDK_URL = 'https://esm.sh/@anthropic-ai/sdk@0.130.0';
const dom = { DOMParser };
const clean = (s) => cleanSvg(s, dom);
const ruler = document.createElement('canvas').getContext('2d');
const measure = (text, size, bold) => { ruler.font = `${bold ? 700 : 400} ${size}px "Avenir Next", "Helvetica Neue", Arial, sans-serif`; return ruler.measureText(text).width; };
// Drawing with AI needs a key, so it lives at ?ai. Everyone else never meets a key, a setting or a model.
const AI = new URLSearchParams(window.location.search).has('ai');
const paper = () => (window.innerWidth < 640 ? 560 : 900);
const $ = (sel) => document.querySelector(sel);
const app = $('#app');

const state = {
  sources: [],
  pasted: '',
  focus: '',
  deck: null,
  index: 0, // 0 = overview when present, else first idea
  mode: 'look',
  recall: null, // { key, hide, results }
  explain: null, // { key, text, result, busy, picture }
  controller: null,
  tokens: { input: 0, output: 0, cached: 0 },
};

// ── tiny DOM helper: text is always set via textContent, never parsed as HTML ──
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}
const mount = (...nodes) => { app.replaceChildren(...nodes); app.focus({ preventScroll: true }); };

function toast(msg, ms = 5000) {
  const t = h('div', { class: 'toast', text: msg });
  $('#toasts').append(t);
  setTimeout(() => t.remove(), ms);
}

// ── settings & key ──
const settings = () => ({ model: '', maxIdeas: DEFAULTS.maxIdeas, maxRounds: DEFAULTS.maxRounds, ...store.loadSettings() });
const clampInt = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, Math.round(+v))) : d);

function openSettings() {
  const dlg = $('#settings');
  const f = dlg.querySelector('form');
  const s = settings();
  f.key.value = store.loadKey();
  f.remember.checked = store.keyRemembered();
  const fillModels = () => {
    const key = f.key.value;
    const badge = dlg.querySelector('#provider');
    badge.hidden = !key.trim();
    badge.textContent = `Detected: ${PROVIDER_NAMES[providerFor(key)]}`;
    f.model.replaceChildren(...MODELS[providerFor(key)].map((m) => h('option', { value: m.id, text: m.label })));
    f.model.value = modelFor(key, s.model);
  };
  fillModels();
  f.key.oninput = fillModels;
  f.maxIdeas.value = s.maxIdeas;
  f.maxRounds.value = s.maxRounds;
  dlg.showModal();
  return new Promise((resolve) => {
    dlg.addEventListener('close', () => {
      if (dlg.returnValue === 'save') {
        store.saveKey(f.key.value.trim(), f.remember.checked);
        store.saveSettings({
          model: f.model.value,
          maxIdeas: clampInt(f.maxIdeas.value, 3, 8, DEFAULTS.maxIdeas),
          maxRounds: clampInt(f.maxRounds.value, 1, 4, DEFAULTS.maxRounds),
        });
      }
      resolve(dlg.returnValue === 'save');
    }, { once: true });
  });
}

let sdk;
async function getModel({ prompt = true } = {}) {
  if (!AI) return null;
  let key = store.loadKey();
  if (!key) {
    if (!prompt) return null;
    if (!(await openSettings())) return null;
    key = store.loadKey();
    if (!key) return null;
  }
  if (providerFor(key) === 'claude') sdk ??= (await import(SDK_URL)).default;
  return createModel({ Anthropic: sdk, apiKey: key, model: settings().model, onUsage: countTokens, browser: true, onWait: (m) => toast(m, 4000) });
}

function countTokens(u) {
  state.tokens.input += (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
  state.tokens.cached += u.cache_read_input_tokens ?? 0;
  state.tokens.output += u.output_tokens ?? 0;
  const el = $('#tokens');
  el.hidden = false;
  const k = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
  el.textContent = `${k(state.tokens.input)} in · ${k(state.tokens.cached)} cached · ${k(state.tokens.output)} out`;
  el.title = 'Tokens used this session (billed to your key)';
}

// ── home ──
function renderHome() {
  const fileInput = h('input', { type: 'file', multiple: true, accept: AI ? '.pdf,.txt,.md,.markdown,.csv,.tex,image/png,image/jpeg,image/webp,image/gif' : '.pdf,.txt,.md,.markdown', hidden: true, onchange: (e) => addFiles(e.target.files) });
  const chips = h('div', { class: 'sources' });
  // Text read from a PDF is shown and can be corrected: the pictures copy it word for word.
  const drawChips = () => chips.replaceChildren(...state.sources.map((s, i) => {
    const text = textOf(s);
    const box = text == null ? null : h('textarea', { 'aria-label': `Text of ${s.name}`, rows: 10, oninput: (e) => { if (s.kind === 'pdf') s.text = e.target.value; else s.data = e.target.value; } });
    if (box) box.value = text;
    const hint = s.text?.includes('⍰') ? h('small', { text: 'Lines marked ⍰ held a fraction or root that a PDF can’t pass on. They are left out unless you fix them here.' }) : '';
    return h('div', { class: 'source' },
      h('span', { class: `chip ${text == null ? 'off' : ''}` }, s.name, h('button', { 'aria-label': `Remove ${s.name}`, text: '×', onclick: () => { state.sources.splice(i, 1); drawChips(); } })),
      text == null ? h('small', { text: `This file ${whyNot(s)}. Paste its text instead.` }) : h('details', {},
        h('summary', { text: s.emptyPages?.length ? `Check the text (no text on page ${s.emptyPages.join(', ')})` : 'Check the text' }), box), hint);
  }));
  async function addFiles(list) {
    try {
      if ([...list].some((f) => /\.pdf$/i.test(f.name))) toast('Reading the PDF on your device…', 2500);
      state.sources.push(...(await readFiles(list)));
      if (AI) drawChips(); else if (!startFromNotes()) drawChips();
    } catch (err) { toast(err.message); }
  }

  const drop = h('div', {
    class: 'drop',
    ondragover: (e) => { e.preventDefault(); drop.classList.add('over'); },
    ondragleave: () => drop.classList.remove('over'),
    ondrop: (e) => { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer.files); },
  },
  h('h2', { class: 'big', text: 'Use your own notes' }),
  h('p', { class: 'small', text: 'Paste them here, or drop a PDF anywhere on this page. Your own sentences become cards. Nothing is uploaded.' }),
  h('button', { class: 'ghost', type: 'button', text: 'Choose files', onclick: () => fileInput.click() }),
  fileInput,
  chips,
  h('textarea', { placeholder: 'Paste notes', 'aria-label': 'Paste notes',
    oninput: (e) => { state.pasted = e.target.value; },
    // Pasting is enough. Typing still has the button.
    onpaste: (e) => { const box = e.target; if (!AI && !box.value) setTimeout(() => { if (box.value.trim().length >= 40) startFromNotes(); }); } }),
  h('div', { class: 'go' },
    h('button', { class: 'primary', text: 'Make cards', onclick: startFromNotes })),
  !AI ? '' : h('details', { class: 'ai', open: true },
    h('summary', { text: 'Draw with AI instead' }),
    h('p', { class: 'small', text: 'AI rewords your notes and picks a shape for each idea. It can get facts wrong, takes a few minutes and needs your own key.' }),
    h('input', { type: 'text', placeholder: 'Exam topic (optional), e.g. BIO 101 midterm, chapters 4–5', 'aria-label': 'Exam focus', oninput: (e) => { state.focus = e.target.value; } }),
    h('button', { class: 'ghost', text: 'Draw with AI', onclick: start })));
  drop.querySelector('textarea[aria-label="Paste notes"]').value = state.pasted;
  if (AI) drop.querySelector('input[type=text]').value = state.focus;
  drawChips();

  const decks = store.loadDecks();
  const importInput = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: (e) => importDeck(e.target.files[0]) });
  const library = h('aside', { class: 'library' },
    h('h2', { text: 'Your decks' }),
    decks.length
      ? h('ol', {}, decks.map((d) => h('li', {},
        h('button', { class: 'open', onclick: () => openDeck(d) },
          h('b', { text: d.title }),
          h('small', { text: `${d.ideas.length} pictures · ${avgScore(d)} · ${new Date(d.created).toLocaleDateString()}` })),
        dueLabels(d) ? h('button', { class: 'due', text: `Review ${dueLabels(d)}`, title: 'Labels due for review today', onclick: () => openDeck(d, { review: true }) }) : '',
        h('button', { class: 'del', text: 'delete', 'aria-label': `Delete ${d.title}`, onclick: () => { if (confirm(`Delete “${d.title}”?`)) { store.deleteDeck(d.id); renderHome(); } } }))))
      : h('p', { class: 'empty', text: 'No decks yet.' }),
    h('p', {}, h('button', { class: 'linkish', text: 'See an example made from notes', onclick: openExample })),
    h('p', {}, h('button', { class: 'linkish', text: 'Import a deck file', onclick: () => importInput.click() }), importInput));
  mount(h('section', { class: 'home' },
    readyCard({ h, openChapter }),
    h('div', { class: 'own' }, drop, library)));
  dropped = addFiles;
}

// Files dropped or text pasted anywhere on the opening screen count, not only in the box.
let dropped = null;
const onHome = () => !state.deck && !state.controller && Boolean($('.home'));
document.addEventListener('dragover', (e) => { if (onHome()) e.preventDefault(); });
document.addEventListener('drop', (e) => { if (onHome() && !e.defaultPrevented && e.dataTransfer.files.length) { e.preventDefault(); dropped(e.dataTransfer.files); } });
document.addEventListener('paste', (e) => {
  if (AI || !onHome() || e.target.closest?.('input, textarea, select')) return;
  if (e.clipboardData.files.length) return dropped(e.clipboardData.files);
  const text = e.clipboardData.getData('text/plain');
  if (text.trim().length >= 40) { state.pasted = text; startFromNotes(); }
});

/** A ready-made chapter as a deck. Same id each time, so its review progress is kept. */
function openChapter(notes, from) {
  const id = `ready-${from.url}`;
  openDeck({ ...deckFromNotes(notes, { clean, DOMParser, measure, width: paper(), name: from.name }), id, from, recall: store.loadDecks().find((d) => d.id === id)?.recall ?? {} });
}

const dueLabels = (d) => dueByPicture(d).reduce((n, p) => n + p.due, 0);

const avgScore = (d) => {
  if (d.from) return d.from.name;
  if (d.made === 'notes') return d.imported ? 'shared deck' : 'from your notes';
  const s = d.ideas.filter((i) => i.svg && i.questions?.length && i.score != null);
  return s.length ? `${Math.round((s.reduce((n, i) => n + i.score, 0) / s.length) * 100)}% checked` : 'shared deck';
};

async function openExample() {
  try {
    const res = await fetch('examples/cellular-respiration/notes.md');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    // The same code that runs on a student's notes, so the example shows exactly what they will get.
    openDeck({ ...deckFromNotes(await res.text(), { clean, DOMParser, measure, width: paper(), name: 'Example notes' }), id: 'example-cellular-respiration', example: true });
  } catch (err) { toast(`Couldn’t load the example: ${err.message}`); }
}

async function importDeck(file) {
  if (!file) return;
  try {
    const deck = deckFromJson(await file.text(), clean);
    if (!store.saveDeck(deck)) toast('Imported, but this browser wouldn’t save it.');
    openDeck(deck);
  } catch (err) { toast(`Couldn’t import: ${err.message}`); }
}

// ── from notes, no AI ──
const textOf = (s) => (s.kind === 'pdf' ? s.text ?? null : s.kind === 'text' && !/\.(?:csv|tex|rtf|html?)$/i.test(s.name) ? s.data : null);
const whyNot = (s) => s.problem ?? (s.kind === 'image' ? 'is a picture, so there is no text to copy' : 'has code mixed into the text');

function startFromNotes() {
  const sources = [...state.sources, ...(state.pasted.trim() ? [{ kind: 'text', name: 'Your notes', data: state.pasted }] : [])];
  if (!sources.length) { toast('Paste your notes or drop a file first.'); return false; }
  const usable = sources.filter((s) => textOf(s)?.trim());
  const skipped = sources.filter((s) => !textOf(s)?.trim()).map((s) => `${s.name} (${textOf(s) == null ? whyNot(s) : 'is empty'})`);
  if (!usable.length) { toast(`Nothing to copy: ${skipped.join('; ')}.`, 9000); return false; }
  const deck = deckFromNotes(usable.map(textOf).join('\n\n'), { clean, DOMParser, measure, width: paper(), name: usable.length === 1 ? usable[0].name : `${usable.length} files` });
  deck.coverage.left.push(...skipped);
  for (const p of usable.filter((x) => x.kind === 'pdf')) {
    deck.coverage.left.push(`Any figures, photos or handwriting in ${p.name}`);
    if (p.emptyPages?.length) deck.coverage.left.push(`${p.name}, page ${p.emptyPages.join(', ')}: no text on it`);
  }
  if (!deck.ideas.length) { toast('There were no sentences to copy. Paste some notes as plain text.', 8000); return false; }
  if (state.redo) store.deleteDeck(state.redo); // the corrected text replaces the deck it came from
  state.redo = null;
  state.made = { id: deck.id, text: usable.map(textOf).join('\n\n') };
  if (!store.saveDeck(deck)) toast('This browser wouldn’t save the deck — use Export to keep it.');
  state.sources = []; state.pasted = ''; state.focus = '';
  openDeck(deck);
  return true;
}

/** Back to the text of the deck just made, to correct what a PDF garbled. */
function fixText() {
  state.pasted = state.made.text; state.redo = state.made.id; state.deck = null;
  renderHome();
  const box = app.querySelector('textarea[aria-label="Paste notes"]');
  box.rows = 16; box.focus(); box.setSelectionRange(0, 0); box.scrollIntoView({ block: 'center' });
}

// ── run ──
async function start() {
  const sources = [...state.sources];
  if (state.pasted.trim()) sources.push({ kind: 'text', name: 'Pasted notes', data: state.pasted });
  if (!sources.length) return toast('Add some material first: drop a file or paste your notes.');
  let source;
  try { source = sourceBlocks(sources); } catch (err) { return toast(err.message); }
  let claude;
  try { claude = await getModel(); } catch (err) { return toast(err.message); }
  if (!claude) return;

  const s = settings();
  state.controller = new AbortController();
  const rows = new Map();
  const list = h('ol', { class: 'steps' });
  const title = h('h1', {}, h('span', { class: 'pulse' }), 'Reading…');
  const lede = h('p', { class: 'lede', text: `Finding the core ideas in ${sources.map((x) => x.name).join(', ')}.` });
  mount(h('section', { class: 'run' }, title, lede, list,
    h('p', {}, h('button', { class: 'ghost', text: 'Stop', onclick: () => state.controller.abort() }))));

  const row = (id, n, name, sub) => {
    const st = h('span', { class: 'st', text: 'waiting' });
    const thumb = h('div', { class: 'thumb' });
    const li = h('li', {}, h('span', { class: 'num', text: n }), h('div', { class: 't' }, h('b', { text: name }), h('small', { text: sub })), st, thumb);
    list.append(li);
    rows.set(id, { st, thumb });
  };
  const status = (id, text, cls = '') => { const r = rows.get(id); if (r) { r.st.textContent = text; r.st.className = `st ${cls}`; } };
  const thumb = (id, svg) => { const r = rows.get(id); if (r && svg) r.thumb.replaceChildren(h('img', { src: svgUrl(svg), alt: '' })); };

  const onEvent = (e) => {
    if (e.type === 'map') {
      title.replaceChildren(h('span', { class: 'pulse' }), e.map.title);
      lede.textContent = `${e.map.ideas.length} ideas. Drawing and checking each one.`;
      row('overview', '★', 'The big picture', 'overview map');
      e.map.ideas.forEach((i) => row(i.id, i.n, i.title, `as a ${i.shape} — ${i.why_shape}`));
    } else if (e.type === 'overview') {
      status('overview', e.status === 'done' ? 'drawn' : e.status === 'failed' ? 'couldn’t draw' : 'drawing…', e.status === 'done' ? 'ok' : e.status === 'failed' ? 'bad' : '');
      thumb('overview', e.result?.svg);
    } else if (e.type === 'idea') {
      const pct = (x) => `${Math.round(x * 100)}%`;
      const text = {
        drawing: 'drawing…',
        checking: `quizzing the picture (round ${e.round})…`,
        scored: `round ${e.round}: ${pct(e.score ?? 0)}${e.issues ? ` · ${e.issues} label clash${e.issues > 1 ? 'es' : ''}` : ''}`,
        redrawing: `redrawing (round ${e.round})…`,
        done: `${pct(e.score ?? 0)} on the picture-only quiz`,
        failed: `failed: ${e.error}`,
      }[e.status];
      status(e.id, text, e.status === 'done' ? ((e.score ?? 0) >= DEFAULTS.passAt ? 'ok' : '') : e.status === 'failed' ? 'bad' : '');
      if (e.status === 'done') thumb(e.id, e.result?.svg);
    }
  };

  try {
    const deck = await sketch(
      { claude, clean, rasterize: (svg) => rasterize(svg), layout: (svg) => findLayoutIssues(svg), source, focus: state.focus.trim(), sourceNames: sources.map((x) => x.name), onEvent, signal: state.controller.signal },
      { maxIdeas: s.maxIdeas, maxRounds: s.maxRounds },
    );
    if (!deck.ideas.some((i) => i.svg)) throw new SketchError('No pictures came out. Try again or try a different model.');
    if (!store.saveDeck(deck)) toast('This browser wouldn’t save the deck — use Export to keep it.');
    state.sources = []; state.pasted = ''; state.focus = '';
    openDeck(deck);
  } catch (err) {
    toast(err.kind === 'abort' ? 'Stopped.' : err.message, 8000);
    if (err.kind === 'auth') openSettings();
    renderHome();
  } finally {
    state.controller = null;
  }
}

// ── deck ──
function slides(deck) {
  const ideas = deck.ideas.map((i) => ({ ...i, key: i.id }));
  return deck.overview?.svg
    ? [{ key: 'overview', n: '★', title: 'The big picture', shape: 'overview', svg: deck.overview.svg, recall: deck.overview.recall ?? [], caption: deck.overview.caption, hook: deck.overview.hook, questions: [], rounds: [] }, ...ideas]
    : ideas;
}

/** `review`: start in Recall on the first picture with labels due. */
function openDeck(deck, { review = false } = {}) {
  state.deck = deck;
  const first = review ? dueByPicture(deck)[0]?.key : null;
  state.index = first ? Math.max(0, slides(deck).findIndex((s) => s.key === first)) : 0;
  state.mode = first ? 'recall' : 'look';
  state.recall = null;
  state.explain = null;
  renderDeck();
  scrollTo(0, 0); // on phones the button that opened the deck is far down the page
}

function go(i) {
  const all = slides(state.deck);
  state.index = (i + all.length) % all.length;
  state.recall = null;
  state.explain = null;
  renderDeck();
}

function renderDeck() {
  const deck = state.deck;
  const all = slides(deck);
  const cur = all[state.index];
  if ((state.mode === 'quiz' || state.mode === 'explain') && !cur.questions?.length) state.mode = 'look';

  const margin = h('nav', { class: 'margin', 'aria-label': 'Pictures in this deck' },
    h('p', { class: 'title', text: deck.title }),
    h('p', { class: 'subject', text: [deck.subject, deck.focus].filter(Boolean).join(' · ') }),
    h('h2', { text: 'Pictures' }),
    h('ol', { class: 'ideas' }, all.map((s, i) => h('li', {},
      h('button', { 'aria-current': i === state.index ? 'true' : 'false', onclick: () => go(i) },
        s.shape === 'notes' ? '' : h('span', { class: 'n', text: s.n }), // notes often number their own headings
        h('span', { class: 'nm' }, s.title, s.shape === 'notes' ? '' : h('small', { text: s.error && !s.svg ? 'not drawn' : s.shape })),
        s.questions?.length && s.svg && s.score != null ? h('span', { class: `score ${s.score >= (deck.passAt ?? 0.8) ? 'pass' : 'low'}`, text: `${Math.round(s.score * s.questions.length)}/${s.questions.length}`, title: 'Picture-only quiz score' }) : '')))),
    tools('wide'));

  // Rendered twice: in the margin on wide screens, under the picture on phones.
  function tools(where) {
    return h('div', { class: `take ${where}` },
      h('h2', { text: 'Export' }),
      h('div', { class: 'tools' },
        h('button', { class: 'ghost', text: 'This picture as PNG', onclick: () => exportPng(cur) }),
        h('button', { class: 'ghost', text: 'This picture as SVG', onclick: () => cur.svg && download(`${slug(cur.title)}.svg`, cur.svg, 'image/svg+xml') }),
        h('button', { class: 'ghost', text: 'Whole deck as printable page', onclick: () => download(`${slug(deck.title)}.html`, deckToHtml(deck), 'text/html') }),
        h('button', { class: 'ghost', text: 'Deck file (to share or import)', onclick: () => download(`${slug(deck.title)}.sketch.json`, deckToJson(deck), 'application/json') })));
  }

  const tab = (id, label, k) => h('button', { role: 'tab', 'aria-selected': state.mode === id ? 'true' : 'false', onclick: () => { state.mode = id; state.recall = null; renderDeck(); } }, label, h('kbd', { text: k }));
  const body = !cur.svg
    ? h('div', { class: 'sheet empty', text: cur.error ? `This one didn’t draw: ${cur.error}` : 'No picture.' })
    : state.mode === 'recall' ? recallView(cur) : state.mode === 'quiz' ? quizView(cur) : state.mode === 'explain' ? explainView(cur) : lookView(cur);

  const stage = h('section', { class: 'stage' },
    h('div', { class: 'modes', role: 'tablist' }, tab('look', 'Look', '1'), tab('recall', 'Recall', '2'), cur.questions?.length ? [tab('quiz', 'Questions', '3'), tab('explain', 'Explain', '4')] : ''),
    h('h1', {}, cur.shape === 'notes' ? '' : h('span', { class: 'n', text: cur.n }), cur.title),
    body,
    tools('narrow'));

  mount(h('div', { class: 'deck' }, margin, stage));
}

function picture(svg, alt) {
  return h('div', { class: 'sheet' }, h('img', { src: svgUrl(svg), alt, width: 1200, height: 800 }));
}

function lookView(s) {
  const log = s.rounds?.length ? h('details', { class: 'check-log' },
    h('summary', { text: `Check rounds: ${s.rounds.length}` }),
    h('ol', {}, s.rounds.map((r) => h('li', {},
      h('b', { text: `${Math.round(r.score * 100)}%` }), r.round === s.bestRound ? ' — kept' : '',
      r.misses.length || r.issues?.length
        ? h('ul', {}, r.misses.map((m) => h('li', { class: 'miss', text: `${m.q} — ${m.note}` })), (r.issues ?? []).map((i) => h('li', { class: 'miss', text: `Layout: ${i}` })))
        : ' — all answered')))) : '';
  if (s.shape === 'notes') return notesView(s);
  return h('div', {},
    picture(s.svg, `${s.title}, drawn as a ${s.shape}. ${s.caption ?? ''}`),
    h('div', { class: 'notes' },
      h('p', { class: 'caption', text: s.caption || s.core || '' }),
      h('div', { class: 'meta' },
        s.why_shape ? h('p', {}, h('b', { text: `Why a ${s.shape}` }), s.why_shape) : '',
        s.hook ? h('p', {}, h('b', { text: 'Memory hook' }), s.hook) : '',
        s.recall?.length ? h('p', {}, h('b', { text: 'Terms to know' }), s.recall.join(' · ')) : '')),
    log);
}

function notesView(s) {
  const c = state.deck.coverage;
  return h('div', {},
    picture(s.svg, `${s.title}. ${s.core}`),
    c ? h('div', { class: 'proof' },
      state.deck.from
        ? h('p', {}, h('b', { text: 'Copied word for word ' }), 'from ', h('a', { href: state.deck.from.url, target: '_blank', rel: 'noopener noreferrer', text: state.deck.from.name }), ', CC BY 4.0. No AI wrote any of this.')
        : [h('p', {}, h('b', { text: 'Copied from your notes. ' }), 'No AI wrote any of this. If your notes have a mistake, the picture has it too.'),
          h('details', {}, h('summary', { text: 'Compare with your notes' }), h('pre', { text: s.source }))],
      c.left.length
        ? h('details', { class: 'left' }, h('summary', { text: `${c.left.length} ${c.left.length === 1 ? 'thing was' : 'things were'} left out of this deck` }),
          h('p', { class: 'muted', text: 'Tables, formulas, code and anything that couldn’t be copied exactly. Study these from your notes, or correct the text: remove any ⍰ and fix what’s before it.' }),
          h('ul', {}, c.left.map((l) => h('li', { text: l }))))
        : h('p', { class: 'muted', text: `Nothing was left out: all ${c.used} points are in this deck.` }),
      state.made?.id === state.deck.id ? h('p', {}, h('button', { class: 'linkish', text: 'Correct the text', onclick: fixText })) : '') : '');
}

function recallView(s) {
  const deck = state.deck;
  if (!s.recall?.length) return h('div', { class: 'sheet empty', text: 'No labels to practise in this picture.' });
  const stats = deck.recall?.[s.key] ?? {};
  if (!state.recall || state.recall.key !== s.key) state.recall = { key: s.key, hide: pickBlanks(s.recall, stats), results: null };
  const { hide, results } = state.recall;

  const inputs = hide.map((idx, n) => h('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', 'aria-label': `Blank ${n + 1}`, disabled: Boolean(results) }));
  const side = h('div', {});
  const form = h('form', { class: 'blanks', onsubmit: (e) => { e.preventDefault(); check(inputs.map((i) => i.value)); } },
    hide.map((idx, n) => [
      h('label', {}, h('span', { class: 'mark', text: blankMark(n) }), inputs[n]),
      results?.[n].pending
        ? h('div', { class: 'result close' }, `The answer is “${s.recall[idx]}”. Is yours the same?`,
          h('span', { class: 'judge' },
            h('button', { class: 'ghost', type: 'button', text: 'Same', 'aria-label': `Blank ${n + 1}: same answer`, onclick: () => settle(n, true) }),
            h('button', { class: 'ghost', type: 'button', text: 'Different', 'aria-label': `Blank ${n + 1}: different answer`, onclick: () => settle(n, false) })))
        : results ? h('div', { class: `result ${results[n].correct ? 'right' : 'wrong'}` },
          results[n].correct ? `✓ ${s.recall[idx]}` : `✗ It’s “${s.recall[idx]}”`,
          results[n].feedback ? h('small', { text: results[n].feedback }) : '') : '',
    ]),
    h('div', { class: 'actions' },
      results
        ? h('button', { class: 'primary', type: 'button', text: 'Again', onclick: () => { state.recall = null; renderDeck(); } })
        : h('button', { class: 'primary', type: 'submit', text: 'Check' }),
      h('button', { class: 'ghost', type: 'button', text: results ? 'Next picture →' : 'Show me', onclick: () => (results ? go(state.index + 1) : check(inputs.map(() => ''))) })));
  if (results) {
    const right = results.filter((r) => r.correct).length;
    side.append(h('p', { class: 'tally', text: `${right}/${results.length}` }), h('p', { class: 'muted', text: right === results.length ? 'All correct.' : results.some((r) => r.pending) ? 'Decide the close ones yourself: one letter can change a term.' : 'Missed labels are hidden first next time.' }));
    results.forEach((r, n) => { inputs[n].value = r.given; });
  } else {
    side.append(h('p', { class: 'muted', text: 'Fill in each blank from memory.' }));
  }
  side.append(form);

  const shown = results ? s.svg : blankOut(s.svg, hide, dom);
  if (!results) queueMicrotask(() => inputs[0]?.focus());
  return h('div', { class: 'recall' }, picture(shown, `${s.title} with ${hide.length} labels hidden`), side);

  function settle(n, correct) {
    const next = results.map((r, i) => (i === n ? { ...r, pending: false, correct } : r));
    deck.recall = { ...(deck.recall ?? {}), [s.key]: recordResult(deck.recall?.[s.key] ?? {}, s.recall[hide[n]], correct) };
    store.saveDeck(deck);
    state.recall = { ...state.recall, results: next };
    renderDeck();
  }

  async function check(given) {
    const graded = given.map((g, n) => ({ given: g, expected: s.recall[hide[n]], local: localGrade(s.recall[hide[n]], g) }));
    const unsure = graded.map((g, n) => (g.local === 'unsure' ? n : -1)).filter((n) => n >= 0);
    let modelResults = [];
    // Pictures copied from notes are never judged by AI: the student compares the two answers.
    if (unsure.length && deck.made !== 'notes') {
      try {
        const claude = await getModel({ prompt: false });
        if (claude) {
          const out = await claude.call({ task: recallTask(unsure.map((n) => ({ idea: s.title, expected: graded[n].expected, given: graded[n].given }))), schema: RECALL_SCHEMA, effort: 'low', maxTokens: 4000 });
          modelResults = out.results ?? [];
        }
      } catch (err) { toast(`Couldn’t check the close ones: ${err.message}`); }
    }
    const res = graded.map((g, n) => {
      const m = modelResults[unsure.indexOf(n)];
      if (g.local === 'unsure') return m ? { given: g.given, correct: Boolean(m.correct), feedback: m.feedback ?? '' } : { given: g.given, correct: false, pending: true };
      return { given: g.given, correct: g.local === 'right', feedback: '' };
    });
    let next = deck.recall?.[s.key] ?? {};
    res.forEach((r, n) => { if (!r.pending) next = recordResult(next, s.recall[hide[n]], r.correct); });
    deck.recall = { ...(deck.recall ?? {}), [s.key]: next };
    store.saveDeck(deck);
    state.recall = { ...state.recall, results: res };
    renderDeck();
  }
}

function quizView(s) {
  return h('div', {},
    h('p', { class: 'muted', text: 'Answer from memory, then open the answer.' }),
    h('ol', { class: 'quiz' }, s.questions.map((q) => h('li', {},
      h('p', { class: 'q', text: q.q }),
      h('details', {}, h('summary', { text: 'Show answer' }), h('p', { text: q.answer }))))));
}

// Explain: say the idea in your own words, then see which key facts made it in.
const Speech = window.SpeechRecognition ?? window.webkitSpeechRecognition;

function explainView(s) {
  if (state.explain?.key !== s.key) state.explain = { key: s.key, text: '', result: null, busy: false, picture: 'icons' };
  const ex = state.explain;
  const allHidden = s.recall?.length ? blankOut(s.svg, s.recall.map((_, i) => i), dom) : s.svg;
  const pic = ex.result ? picture(s.svg, s.title)
    : ex.picture === 'icons' ? picture(allHidden, `${s.title} with every label hidden`)
      : h('div', { class: 'sheet empty', text: 'Picture hidden.' });

  const box = h('textarea', { class: 'explain-text', rows: 9, placeholder: `Explain “${s.title}” as if to a friend who missed the class.`, 'aria-label': 'Your explanation', disabled: ex.busy || Boolean(ex.result), oninput: (e) => { ex.text = e.target.value; } });
  box.value = ex.text;

  let rec = null;
  const speak = Speech && !ex.result ? h('button', {
    class: 'ghost', type: 'button', text: 'Speak',
    onclick: (e) => {
      const btn = e.currentTarget;
      if (rec) { rec.stop(); return; }
      rec = new Speech();
      rec.continuous = true;
      rec.interimResults = false;
      rec.lang = navigator.language || 'en-US';
      rec.onresult = (ev) => {
        for (let i = ev.resultIndex; i < ev.results.length; i++) if (ev.results[i].isFinal) ex.text = `${ex.text}${ex.text && !ex.text.endsWith(' ') ? ' ' : ''}${ev.results[i][0].transcript.trim()}`;
        box.value = ex.text;
      };
      rec.onend = () => { rec = null; btn.textContent = 'Speak'; };
      rec.onerror = (ev) => toast(`Microphone: ${ev.error}`);
      rec.start();
      btn.textContent = 'Stop';
    },
  }) : '';

  const actions = ex.result
    ? h('div', { class: 'actions' },
      h('button', { class: 'primary', type: 'button', text: 'Again', onclick: () => { state.explain = null; renderDeck(); } }),
      h('button', { class: 'ghost', type: 'button', text: 'Next picture →', onclick: () => go(state.index + 1) }))
    : h('div', { class: 'actions' },
      h('button', { class: 'primary', type: 'button', text: ex.busy ? 'Checking…' : 'Check', disabled: ex.busy, onclick: () => check() }),
      speak,
      h('button', { class: 'ghost', type: 'button', text: ex.picture === 'icons' ? 'Hide picture' : 'Show icons', onclick: () => { ex.picture = ex.picture === 'icons' ? 'none' : 'icons'; renderDeck(); } }));

  const side = h('div', { class: 'explain' },
    ex.result ? '' : h('p', { class: 'muted', text: 'Say what it is, how it works, and the numbers. Labels are hidden; icons stay as cues.' }),
    box, actions, ex.result ? explainResult(s, ex.result) : '');
  return h('div', { class: 'recall' }, pic, side);

  async function check() {
    if (ex.text.trim().split(/\s+/).length < 8) return toast('Write or say a few sentences first.');
    rec?.stop();
    const terms = termsMentioned(s.recall ?? [], ex.text);
    ex.busy = true;
    renderDeck();
    let model = null;
    try {
      const claude = state.deck.made === 'notes' ? null : await getModel({ prompt: false });
      if (claude) model = await claude.call({ task: explainTask(s, ex.text), schema: EXPLAIN_SCHEMA, effort: 'low', maxTokens: 6000 });
    } catch (err) { toast(`Couldn’t check it: ${err.message}`); }
    ex.busy = false;
    ex.result = { terms, model };
    if (model) {
      const covered = s.questions.filter((_, i) => model.facts?.[i]?.covered).length;
      state.deck.told = { ...(state.deck.told ?? {}), [s.key]: { covered, total: s.questions.length, at: Date.now() } };
      store.saveDeck(state.deck);
    }
    if (state.explain === ex) renderDeck();
  }
}

function explainResult(s, { terms, model }) {
  const said = terms.filter((t) => t.said).length;
  const termLine = terms.length ? h('p', { class: 'terms' },
    h('b', { text: `Terms used: ${said}/${terms.length}` }),
    terms.map((t) => h('span', { class: `term ${t.said ? 'right' : 'wrong'}`, text: t.term }))) : '';
  if (!model) {
    // No key: the student ticks the facts off themselves.
    return h('div', { class: 'told' }, termLine,
      h('p', { class: 'muted', text: 'Tick the facts you said.' }),
      h('ul', { class: 'facts' }, s.questions.map((q) => h('li', {}, h('label', {}, h('input', { type: 'checkbox' }), h('span', {}, h('b', { text: q.answer }), h('small', { text: q.q })))))));
  }
  const facts = s.questions.map((q, i) => ({ q, ...(model.facts?.[i] ?? { covered: false, note: '' }) }));
  const covered = facts.filter((f) => f.covered).length;
  return h('div', { class: 'told' },
    h('p', { class: 'tally', text: `${covered}/${facts.length} key facts` }),
    model.next ? h('p', { class: 'next' }, h('b', { text: 'Next time: ' }), model.next) : '',
    h('ul', { class: 'facts' }, facts.map((f) => h('li', { class: f.covered ? 'right' : 'wrong' },
      h('span', { class: 'mark', text: f.covered ? '✓' : '✗' }),
      h('span', {}, h('b', { text: f.q.answer }), h('small', { text: f.note || f.q.q }))))),
    model.wrong?.length ? h('div', { class: 'wrongs' }, h('b', { text: 'Not right' }), h('ul', {}, model.wrong.map((w) => h('li', { text: w })))) : '',
    termLine);
}

async function exportPng(s) {
  if (!s?.svg) return;
  try {
    const png = await rasterize(s.svg, 2);
    download(`${slug(s.title)}.png`, pngBlob(png.data));
  } catch (err) { toast(`Couldn’t make the PNG: ${err.message}`); }
}

// ── global wiring ──
$('#open-settings').hidden = !AI;
$('#open-settings').addEventListener('click', openSettings);
document.querySelector('[data-go=home]').addEventListener('click', () => { if (!state.controller) { state.deck = null; renderHome(); } });
document.addEventListener('keydown', (e) => {
  if (!state.deck || state.controller || e.target.closest('input, textarea, select, dialog')) return;
  if (e.key === 'ArrowRight' || e.key === 'j') go(state.index + 1);
  else if (e.key === 'ArrowLeft' || e.key === 'k') go(state.index - 1);
  else if (['1', '2', '3', '4'].includes(e.key)) { e.preventDefault(); /* or the digit lands in the first answer */ state.mode = ['look', 'recall', 'quiz', 'explain'][+e.key - 1]; state.recall = null; renderDeck(); }
});
window.addEventListener('beforeunload', (e) => { if (state.controller) e.preventDefault(); });

renderHome();
