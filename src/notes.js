// Pictures without AI: every sentence is copied from the student's notes and laid out as cards, with key terms to hide.
// Nothing is reworded, shortened or invented. Each drawn line is compared with the notes afterwards (see `isCopied`);
// a line that can't be drawn faithfully is reported in `coverage.left`, never dropped silently.
// Arrows are drawn only where the notes themselves have one, because an arrow claims "this leads to that".
import { iconBadge } from './icons.js';

const GAP = 18, MAX_H = 1040, MAX_PICTURES = 150;
const SIZE = 25, LEAD = 37, INNER = 22, SIDE = 58;
const PAPER = '#FBF7EE', INK = '#1B1A17', MUTED = '#6A6458', MARKER = '#FFE27A';
const BANDS = ['#2B6CB0', '#2F855A', '#D69E2E', '#6B46C1', '#E4472B'];
const FONT = 'Avenir Next, Helvetica Neue, Arial, sans-serif';

const r1 = (v) => Math.round(v * 10) / 10;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** Rough text width for places without a canvas (tests, CLI). Browsers pass a real one. */
export const estimateWidth = (text, size, bold) => [...text].reduce((w, c) => w
  + (/[ilj.,;:'|!()[\]]/.test(c) ? 0.32 : /[mwMW@%—→]/.test(c) ? 0.92 : /[A-Z0-9+=<>~–]/.test(c) ? 0.68 : /\s/.test(c) ? 0.3 : c.charCodeAt(0) > 0x2e80 ? 1.05 : 0.57), 0) * size * (bold ? 1.06 : 1);

// ── reading ──────────────────────────────────────────────────────────────

const BULLET = /^(\s*)(?:[-*•●◦▪‣–—·]|\d{1,3}[.)]|[a-z]\))\s+(?=\S)/;
const UNREADABLE = /[\u2370\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\uFFFD-\uFFFF\uE000-\uF8FF]|\p{Cs}/u;
const ARROW = /\s*(?:-{1,2}>|[→⟶➔➜])\s*/;

/** Drop markdown marks, keep the words, remember what was bold. */
export function plain(raw) {
  let text = '';
  const bold = [];
  const src = raw.replace(/!?\[([^\]]*)\]\([^)\s]*\)/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\s+/g, ' ').trim()
    .replace(/(^|[\s(])\*(?=[^\s*])([^*]*[^\s*])\*(?=$|[\s).,;:!?])/g, '$1$2');
  const re = /(^|[\s([“"'—–-])\*\*(?=\S)(.*?\S)\*\*(?=$|[^\p{L}\p{N}*])/gu;
  let at = 0;
  for (const m of src.matchAll(re)) {
    text += src.slice(at, m.index) + m[1];
    bold.push([text.length, text.length + m[2].length]);
    text += m[2];
    at = m.index + m[0].length;
  }
  text += src.slice(at);
  return { text, bold };
}

// An unmarked heading. A title claims "all this is about X", so two short facts in a row must not become title and text.
const isHeading = (line, prev, next) => {
  const t = line.trim(), n = next?.trim() ?? '';
  const leads = t.endsWith(':') || (!t.includes(':') && (BULLET.test(next ?? '') || ARROW.test(n) || (/[.!?]$/.test(n) && n.length > t.length * 1.6) || n.length > Math.max(50, t.length * 2)));
  return !prev?.trim() && leads && t.length <= 70 && t.split(/\s+/).length <= 9
    && /^[\p{L}\p{N}]/u.test(t) && !/[.,;!?]$/.test(t) && !BULLET.test(line) && !ARROW.test(t);
};

/**
 * Notes → sections of items. An item keeps its sub-points, so a sub-point is never shown without its parent.
 * @returns {{ title: string, sections: { title: string, path: string, items: object[], raw: string[] }[], left: string[] }}
 */
export function parseNotes(source) {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
  const sections = [], left = [], above = [];
  let cur = null, last = null, para = null, fence = false, before = '';
  let lead = null; // a line ending in ":" that the plain lines under it belong to
  const lengths = lines.map((l) => l.trim().length).filter(Boolean).sort((a, b) => a - b);
  const margin = lengths[Math.floor(lengths.length * 0.9)] ?? 0;
  // Does this line carry on the one above? Joining two separate facts makes a false one, so join only when it is clear.
  // 'keep' = can't tell: same card, with the student's own line break left in.
  const follow = (prev, next, first) => {
    if (/(?:-{1,2}>|[→⟶➔➜])$/.test(prev) || /^(?:-{1,2}>|[→⟶➔➜])/.test(next)) return 'join';
    const runsOn = /^[\p{Ll}),;:]/u.test(next) || LEANS.test(next);
    const full = margin <= 130 && prev.length >= Math.max(50, margin * 0.8);
    const unsure = runsOn || full ? 'keep' : 'new';
    if (ARROW.test(prev) || ARROW.test(next)) return unsure;
    if (/[.!?]["”’)\]]?$/.test(prev)) return runsOn || full ? 'join' : 'new';
    if (/[,;(]$/.test(prev) || /^[),;]/.test(next) || (/\p{Ll}-$/u.test(prev) && /^\p{Ll}/u.test(next))) return 'join';
    return full && /^\p{Ll}/u.test(next) && !/^\p{Ll}/u.test(first) ? 'join' : unsure;
  };
  const open = (title, level) => {
    while (above.length && above.at(-1).level >= level) above.pop();
    cur = { title, level, path: above.map((a) => a.title), items: [], raw: [] };
    if (level < 7) above.push({ title, level });
    sections.push(cur);
    last = para = lead = null;
  };
  const add = (raw, indent, num) => {
    if (!cur) open('', 7);
    const item = { raw, indent, num, kids: [] };
    // Deeper than the line above, or the list introduced by "…:" → a sub-point of it.
    let up = last;
    while (up && !(up.indent < indent)) up = up.up;
    item.up = up ?? null;
    (up ? up.kids : cur.items).push(item);
    last = item;
    return item;
  };

  lines.forEach((line, n) => {
    const t = line.trim();
    if (/^(```|~~~)/.test(t)) { fence = !fence; left.push(t); para = null; return; }
    if (fence) { if (t) left.push(t); return; }
    if (!t || /^([-=*_])\1{2,}$/.test(t)) { if (lead || (last?.para && !last.raw.trim().endsWith(':'))) last = null; para = lead = null; return; }
    if (/^\|.*\|$/.test(t)) { if (!/^[|\s:-]+$/.test(t)) left.push(t); para = lead = null; return; } // a row without its header can mislead
    const h = /^(#{1,6})\s+(.*?)\s*#*$/.exec(t);
    if (h) return open(plain(h[2]).text, h[1].length);
    if (isHeading(line, lines[n - 1], lines[n + 1])) { open(plain(t).text, 7); cur.soft = t; return; }
    const b = BULLET.exec(line);
    const how = para && !b ? follow(plain(before).text, plain(t).text, plain(para.raw).text) : 'new';
    if (b) {
      lead = null;
      const num = /\d+/.exec(b[0])?.[0] ?? '';
      if (last?.para && !last.raw.trim().endsWith(':')) last = null;
      para = add(line.slice(b[0].length), b[1].length, num);
    } else if (how === 'keep') {
      (para.more ??= []).push(t);
    } else if (how === 'join') {
      const gap = /\p{Ll}-$/u.test(before) && /^\p{Ll}/u.test(t) ? '' : ' ';
      if (para.more) para.more[para.more.length - 1] += gap + t; else para.raw += gap + t;
    } else if (lead || (para && before.endsWith(':'))) {
      lead ??= para;
      para = add(t, lead.indent + 1, '');
    } else {
      last = null;
      para = add(t, -1, '');
      para.para = true;
    }
    before = t;
    cur.raw.push(line.trimEnd());
  });

  // Characters with no meaning (maths fonts in PDFs do this): leave out the whole point, not just the character.
  const allLines = (it) => [it.raw, ...(it.more ?? []), ...it.kids.flatMap(allLines)];
  const readable = (it) => {
    if ([it.raw, ...(it.more ?? [])].some((r) => UNREADABLE.test(r))) { left.push(...allLines(it).map((r) => r.replace(new RegExp(UNREADABLE, 'gu'), '□'))); return false; }
    it.kids = it.kids.filter(readable);
    return true;
  };
  for (const s of sections) { const had = s.items.length; s.items = s.items.filter(readable); s.emptied = had > 0 && !s.items.length; }

  // A short line taken for a heading but with nothing under it is a fact, not a title.
  const kept = [];
  for (const s of sections) {
    if (s.items.length) kept.push(s);
    else if (s.soft) {
      const item = { raw: s.soft, indent: -1, num: '', kids: [] };
      if (!kept.length || kept.at(-1).path.join() !== s.path.join()) kept.push({ ...s, title: '', items: [item], raw: [s.soft] });
      else { kept.at(-1).items.push(item); kept.at(-1).raw.push(s.soft); }
    }
  }
  const top = sections[0];
  // The notes' own title: a first heading with nothing directly under it and no other heading at its level.
  const title = top && !top.items.length && !top.soft && sections.filter((s) => s.level <= top.level).length === 1 ? top.title : '';
  for (const s of sections) {
    if (!s.items.length && !s.soft && !s.emptied && s.title && s.title !== title && !kept.some((k) => k.path.includes(s.title))) left.push(`${s.title} (a heading with nothing under it)`);
  }
  return {
    title,
    sections: kept.map((s) => ({ ...s, path: s.path.filter((p) => p !== title).join(' › ') })),
    left,
  };
}

const ABBREV = /(?:^|[\s(])(?:e\.g|i\.e|etc|vs|dr|mr|mrs|ms|prof|figs?|no|st|eq|approx|ca|cf|al|vol|pp?|ch|sec|min|max|[A-Z]|(?:[A-Z]\.)+[A-Z])\.$/i;
// A sentence that leans on the one before it stays with it: "It does not need oxygen" alone says nothing.
const LEANS = /^(?:it|its|this|these|that|those|they|their|them|he|she|his|her|such|both|each|here|there|but|however|so|then|thus|therefore|hence|instead|otherwise|also|and|or|yet|because|although|unlike|similarly|conversely|for example|for instance|as a result|in contrast|except|unless|only|not|no)\b/i;

export function sentences(text) {
  const out = [];
  let from = 0;
  for (const m of text.matchAll(/[.!?]["”’)\]]?\s+(?=["“‘(]?[\p{Lu}\p{N}])/gu)) {
    const end = m.index + m[0].length;
    if (ABBREV.test(text.slice(from, m.index + 1))) continue;
    out.push([from, end]);
    from = end;
  }
  out.push([from, text.length]);
  const glued = [];
  for (const [a, b] of out) {
    if (glued.length && LEANS.test(text.slice(a, b))) glued.at(-1)[1] = b;
    else glued.push([a, b]);
  }
  return glued;
}

// ── key terms ────────────────────────────────────────────────────────────

const WEAK = new Set(('a an the of and or to in on for by with from as at is are was were be been it its this that these those not no yes '
  + 'if when then than so but also very more most less least all any some each every which who what how why can may will must should does do '
  + 'did has have had there here into out up down one').split(' '));
const FILLER = /^(?:overall|note|notes|nb|example|examples|remember|important|summary|result|results|key point|key points|tip|warning|definition|also|total|totals|q|a)$/i;
const strong = (s) => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).some((w) => !WEAK.has(w));

/** Which words of a line to hide in practice: the student's own bold first, then numbers, names and defined terms. */
export function pickTerms({ text, bold }, { common = new Set(), max = 2 } = {}) {
  const found = [];
  const take = (a, b, cap) => {
    while (a < b && /[\s,.;:("“]/.test(text[a])) a++;
    while (b > a && /[\s,.;:"”]/.test(text[b - 1])) b--;
    const t = text.slice(a, b);
    if (found.length >= cap || !t || t.length > 42 || !strong(t)) return;
    if (found.some(([x, y]) => a < y && b > x) || found.some(([x, y]) => text.slice(x, y).toLowerCase() === t.toLowerCase())) return;
    found.push([a, b]);
  };
  for (const [a, b] of bold) take(a, b, 3);
  if (!found.length) {
    const def = /^(.{2,42}?)(?::\s|\s[–—-]\s|\s(?:is|are|means|refers to|was|were)\s)/.exec(text);
    if (def && !LEANS.test(def[1]) && !FILLER.test(def[1].trim())) take(/^(?:the|an?)\s/i.exec(def[1])?.[0].length ?? 0, def[1].length, max);
    for (const m of text.matchAll(/(?<![\p{L}\p{N}.,])[~≈<>≤≥+−-]?\s?\d[\d,.]*(?:\s?[–-]\s?\d[\d,.]*)?(?:\s?[%°][CF]?|\s(?:January|February|March|April|May|June|July|August|September|October|November|December)(?:\s\d{4})?|\s\p{L}[\p{L}₂²³/]{0,11}(?![\p{L}\p{N}-]))?/gu)) {
      const words = m[0].trim().split(/\s+/);
      const weakTail = words.length > 1 && WEAK.has(words.at(-1).toLowerCase());
      take(m.index, m.index + (weakTail ? m[0].trimEnd().length - words.at(-1).length : m[0].length), max);
    }
    for (const m of text.matchAll(/(?<=[\p{Ll},;:)]\s)\p{Lu}[\p{L}\p{N}₀-₉⁺⁻+-]+(?:\s\p{Lu}[\p{L}\p{N}-]+){0,3}/gu)) take(m.index, m.index + m[0].length, max);
    if (!found.length) {
      const words = [...text.matchAll(/\p{L}[\p{L}-]{5,}/gu)].filter((m) => !WEAK.has(m[0].toLowerCase()));
      const best = words.sort((x, y) => (common.has(y[0].toLowerCase()) - common.has(x[0].toLowerCase())) || y[0].length - x[0].length)[0];
      if (best) take(best.index, best.index + best[0].length, max);
    }
  }
  return found.sort((x, y) => x[0] - y[0]);
}

// ── drawing ──────────────────────────────────────────────────────────────

// Icons only repeat a word that is in the sentence. They never add a claim.
const CUES = [
  [/\bATP\b|\bbatter(?:y|ies)\b|\bvoltage\b/, 'battery'], [/\bDNA\b|\bRNA\b|\bgenes?\b|\bchromosomes?\b/, 'dna'], [/\bbrain\b|\bneurons?\b/i, 'brain'],
  [/\bheart\b|\bcardiac\b/i, 'heart'], [/\bwater\b|\bH[₂2]O\b/i, 'drop'], [/\bsunlight\b|\bsun\b/i, 'sun'], [/\bplants?\b|\bleaf\b|\bleaves\b|\bchloroplasts?\b/i, 'leaf'],
  [/\bcells?\b|\bmitochondri\w+|\bcytoplasm\b/i, 'cell'], [/\bwars?\b|\bbattles?\b|\binvasion\b/i, 'sword'], [/\bprices?\b|\bcosts?\b|\bprofits?\b|\bmoney\b/i, 'coin'],
  [/\btemperatures?\b|°[CF]\b/i, 'thermometer'], [/\batoms?\b|\belectrons?\b|\bprotons?\b/i, 'atom'], [/\benzymes?\b|\bacids?\b|\breactions?\b/i, 'flask'],
  [/\boxygen\b|\bcarbon dioxide\b|\bCO[₂2]\b|\bgas(?:es)?\b/i, 'cloud'], [/\bpopulation\b|\bpeople\b|\bvoters?\b|\bcitizens?\b/i, 'people'],
  [/\bkings?\b|\bqueens?\b|\bemperors?\b/i, 'crown'], [/\bworld\b|\bglobal\b/i, 'globe'], [/\blaws?\b|\bconstitution\b|\btreat(?:y|ies)\b/i, 'book'], [/\bdata\b|\bstatistics\b/i, 'chart'],
];
const cue = (text) => CUES.find(([re]) => re.test(text))?.[1] ?? '';

/** Wrap a line into rows of runs. A key term stays in one piece. */
function wrap({ text, terms }, width, measure, size = SIZE) {
  const atoms = []; // things that can't be broken: a word, or a term with the punctuation touching it
  let runs = [];
  const flush = () => { if (runs.length) atoms.push(runs); runs = []; };
  const words = (s) => s.split(/( +)/).forEach((p) => { if (/^ +$/.test(p)) flush(); else if (p) runs.push({ t: p }); });
  let at = 0;
  for (const [a, b] of terms) { words(text.slice(at, a)); runs.push({ t: text.slice(a, b), term: true }); at = b; }
  words(text.slice(at));
  flush();

  const w = (r) => measure(r.t, size, r.term) + (r.term ? 14 : 0);
  const space = measure(' ', size, false) || size * 0.28;
  const rows = [];
  let row = [], x = 0;
  const push = (group) => {
    const gw = group.reduce((n, r) => n + w(r), 0);
    if (x && x + space + gw > width) { rows.push(row); row = []; x = 0; }
    if (x) x += space;
    for (const r of group) { row.push({ ...r, x, w: w(r) }); x += w(r); }
  };
  for (const group of atoms) {
    const gw = group.reduce((n, r) => n + w(r), 0);
    if (gw <= width) { push(group); continue; }
    // Too long for a row: break a word between letters, or give up on hiding the term. The letters stay the same.
    for (const r of group) for (const piece of r.t.split(' ')) {
      let part = '';
      for (const c of piece) { if (part && w({ t: part + c }) > width) { push([{ t: part }]); part = ''; } part += c; }
      if (part) push([{ t: part }]);
    }
  }
  if (row.length) rows.push(row);
  return rows;
}

const label = (t, x, y, w, attrs) => `<text x="${r1(x)}" y="${r1(y)}" textLength="${r1(Math.max(1, w))}" lengthAdjust="spacingAndGlyphs" ${attrs}>${esc(t)}</text>`;

function rowSvg(row, x, y, size = SIZE) {
  // Neighbouring plain words become one label, so the text reads and copies normally.
  const parts = [];
  for (const r of row) {
    const p = parts.at(-1);
    if (p && !p.term && !r.term) { p.t += (r.x - (p.x + p.w) > 1 ? ' ' : '') + r.t; p.w = r.x + r.w - p.x; } else parts.push({ ...r });
  }
  return parts.map((p) => (p.term
    ? `<rect x="${r1(x + p.x)}" y="${r1(y - size * 0.95)}" width="${r1(p.w)}" height="${r1(size * 1.3)}" rx="7" fill="${MARKER}"/>`
      + label(p.t, x + p.x + p.w / 2, y, p.w - 14, `font-size="${size}" font-weight="700" fill="${INK}" text-anchor="middle" data-recall="true"`)
    : label(p.t, x + p.x, y, p.w, `font-size="${size}" fill="${INK}"`))).join(' ');
}

/** One card: the item and its sub-points. Returns the height and a function that draws it at (x, y). */
function card(item, width, band, measure, narrow) {
  const pic = narrow ? '' : cue(item.lines.map((l) => l.text).join(' '));
  const side = item.num || pic ? SIDE : 0;
  const inner = width - INNER * 2 - 8 - side;
  const blocks = [];
  let h = INNER;
  for (const line of item.lines) {
    const indent = line.depth * 30;
    if (line.chain) {
      const boxes = line.chain.map((c) => ({ c, rows: wrap(c, inner - indent - 28, measure) }));
      const wide = boxes.map((b) => Math.max(...b.rows.map((r) => r.at(-1).x + r.at(-1).w)) + 28);
      const across = boxes.every((b) => b.rows.length === 1) && wide.reduce((a, b) => a + b, 0) + (boxes.length - 1) * 48 <= inner - indent;
      const top = h;
      if (across) h += LEAD + 24;
      else for (const b of boxes) { b.y = h; b.h = b.rows.length * LEAD + 14; h += b.h + 34; }
      if (!across) h -= 24;
      blocks.push((x, y) => {
        let bx = x + indent, out = '';
        boxes.forEach((b, i) => {
          const by = across ? y + top : y + b.y, bw = across ? wide[i] : inner - indent, bh = across ? LEAD + 14 : b.h;
          out += `<rect x="${r1(bx)}" y="${r1(by)}" width="${r1(bw)}" height="${r1(bh)}" rx="12" fill="${PAPER}" stroke="${INK}" stroke-width="2"/>`;
          out += b.rows.map((r, k) => rowSvg(r, bx + 14, by + 7 + LEAD * (k + 0.72))).join(' ');
          if (i < boxes.length - 1) {
            const [x1, y1, x2, y2] = across ? [bx + bw + 7, by + bh / 2, bx + bw + 38, by + bh / 2] : [bx + 30, by + bh + 5, bx + 30, by + bh + 28];
            const [dx, dy] = across ? [-11, 7] : [7, -11];
            out += `<path d="M${r1(x1)},${r1(y1)} L${r1(x2)},${r1(y2)} M${r1(x2 + dx)},${r1(y2 - Math.abs(dy))} L${r1(x2)},${r1(y2)} L${r1(across ? x2 + dx : x2 - dx)},${r1(across ? y2 + dy : y2 + dy)}" fill="none" stroke="${INK}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>`;
          }
          if (across) bx += bw + 48;
        });
        return `<g class="fact">${out}</g>`;
      });
    } else {
      const rows = wrap(line, inner - indent, measure);
      const top = h;
      h += rows.length * LEAD + 4;
      blocks.push((x, y) => (line.depth ? `<circle cx="${r1(x + indent - 14)}" cy="${r1(y + top + LEAD * 0.48)}" r="4.5" fill="${band}"/>` : '')
        + `<g class="fact">${rows.map((r, k) => rowSvg(r, x + indent, y + top + LEAD * (k + 0.72))).join(' ')}</g>`);
    }
  }
  h = Math.max(h + INNER - 6, side ? 88 : 0);
  return {
    h,
    draw: (x, y, height) => `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(width)}" height="${r1(height)}" rx="16" fill="#FFFFFF" stroke="${INK}" stroke-width="2.5"/>`
      + `<rect x="${r1(x + 8)}" y="${r1(y + 14)}" width="7" height="${r1(height - 28)}" rx="3.5" fill="${band}"/>`
      + (item.num
        ? `<circle cx="${r1(x + 52)}" cy="${r1(y + 43)}" r="23" fill="${band}"/><text x="${r1(x + 52)}" y="${r1(y + 51)}" font-size="23" font-weight="800" fill="#FFFFFF" text-anchor="middle">${esc(item.num)}</text>`
        : iconBadge(pic, x + 52, y + 43, 24, band))
      + blocks.map((b) => b(x + INNER + 8 + side, y)).join(''),
  };
}

function page(head, rows, measure, { W, PAD }) {
  let y = PAD, out = '';
  if (head.path) { out += `<text x="${PAD}" y="${y + 18}" font-size="19" fill="${MUTED}">${esc(head.path)}</text>`; y += 28; }
  for (const r of wrap({ text: head.title, terms: [] }, W - PAD * 2 - (head.part ? 110 : 0), (t, s) => measure(t, s, true), 38)) {
    out += `<text x="${PAD}" y="${r1(y + 36)}" font-size="38" font-weight="800" fill="${INK}">${esc(r.map((a) => a.t).join(' '))}</text>`;
    y += 48;
  }
  if (head.part) out += `<text x="${W - PAD}" y="${r1(PAD + (head.path ? 28 : 0) + 34)}" font-size="20" fill="${MUTED}" text-anchor="end">${esc(head.part)}</text>`;
  y += 12;
  for (const row of rows) {
    const h = Math.max(...row.map((c) => c.h));
    let x = PAD;
    for (const c of row) { out += c.draw(x, y, h); x += c.width + GAP; }
    y += h + GAP;
  }
  const H = Math.ceil(y - GAP + PAD);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${FONT}"><rect width="${W}" height="${H}" fill="${PAPER}"/>${out}</svg>`;
}

// ── checking ─────────────────────────────────────────────────────────────

const squash = (s) => s.replace(/!?\[([^\]]*)\]\([^)\s]*\)/g, '$1').replace(/-{1,2}>|[→⟶➔➜]/g, '').replace(/[\s*`]/g, '');

/** True when a drawn line appears, letter for letter and in order, in the notes (spaces and markdown marks aside). */
export const isCopied = (drawn, source) => squash(drawn).length > 0 && squash(source).includes(squash(drawn));

const factsIn = (svg, DOMParser) => [...new DOMParser().parseFromString(svg, 'image/svg+xml').getElementsByTagName('g')]
  .filter((g) => g.getAttribute('class') === 'fact').map((g) => g.textContent);

// ── deck ─────────────────────────────────────────────────────────────────

/** An item and its sub-points as lines. Long ones may be split between sentences, never inside one. */
function linesOf(item, depth = 0) {
  const raws = [item.raw, ...(item.more ?? [])];
  const parts = raws.flatMap((raw, i) => {
    const { text, bold } = plain(raw);
    const part = (a, b) => ({ text: text.slice(a, b).trimEnd(), bold: bold.filter(([x, y]) => x >= a && y <= b).map(([x, y]) => [x - a, y - a]), depth, run: i > 0 });
    return depth || item.kids.length || item.more || text.length <= 220 ? [part(0, text.length)] : sentences(text).map(([a, b]) => part(a, b));
  });
  return { parts, kids: item.kids.flatMap((k) => { const l = linesOf(k, depth + 1); return [...l.parts, ...l.kids]; }) };
}

// "A → B, C → D" may be two claims, and "6C (→ 3C)" splits a bracket. Boxes are drawn only for a plain chain.
const isChain = (cut) => cut.length >= 2 && cut.length <= 8 && cut.every((c, i) => c && c.length <= 90 && !/[.!?;]\s+\S/.test(c) && !/[⇌↔⇄]/.test(c)
  && (c.match(/[([]/g) ?? []).length === (c.match(/[)\]]/g) ?? []).length
  && (i === 0 || i === cut.length - 1 || !/[,;/]|\b(?:and|or|but|while|whereas)\b/i.test(c)));

function withTerms(line, seen, common) {
  const pick = (l, max) => ({ ...l, terms: pickTerms(l, { common, max }).filter(([a, b]) => { const t = l.text.slice(a, b).toLowerCase(); return !seen.has(t) && seen.add(t); }) });
  const cut = line.text.split(ARROW);
  if (isChain(cut)) {
    let at = 0;
    const chain = cut.map((t) => {
      const from = line.text.indexOf(t, at);
      at = from + t.length;
      const whole = t.length <= 34 && strong(t) && !seen.has(t.toLowerCase()) && !/:\s/.test(t);
      if (whole) { seen.add(t.toLowerCase()); return { text: t, terms: [[0, t.length]] }; }
      return pick({ text: t, bold: line.bold.filter(([a, b]) => a >= from && b <= at).map(([a, b]) => [a - from, b - from]) }, 1);
    });
    return { ...line, terms: [], chain };
  }
  return pick(line, 2);
}

/** "Fill the gap" questions: the student's own line, under the lines it belongs to. */
function gaps(lines) {
  const said = (l) => (l.chain ? l.chain.map((c) => c.text).join(' → ') : l.text);
  return lines.flatMap((line, n) => {
    const above = [];
    for (let i = n, d = line.depth; i >= 0; i--) if (lines[i].depth < d && !lines[i].run) { above.unshift(said(lines[i])); d = lines[i].depth; }
    let from = n, to = n;
    while (lines[from].run) from--;
    while (lines[to + 1]?.run) to++;
    const parts = line.chain ?? [line];
    return parts.flatMap((p, i) => p.terms.map(([a, b]) => {
      const gap = parts.map((o, j) => (j === i ? `${o.text.slice(0, a)}_____${o.text.slice(b)}` : o.text)).join(' → ');
      const own = lines.slice(from, to + 1).map((l, k) => (from + k === n ? gap : said(l))).join(' / ');
      return { q: [...above, own].join(' › '), answer: p.text.slice(a, b) };
    }));
  }).filter(({ q, answer }) => !q.toLowerCase().includes(answer.toLowerCase())); // the answer must not be in the question
}

/**
 * Build a deck from plain-text notes. Same input, same deck: no model, no network, no randomness.
 * @param {string} source
 * @param {{ clean: Function, DOMParser: Function, measure?: Function, name?: string, width?: number }} deps
 */
export function deckFromNotes(source, { clean, DOMParser, measure = estimateWidth, name = 'Your notes', width: W = 900 }) {
  const narrow = W < 700, PAD = narrow ? 20 : 36; // a phone gets narrower pictures, so the words stay readable
  const doc = parseNotes(source);
  const counts = new Map();
  for (const w of source.toLowerCase().match(/\p{L}{6,}/gu) ?? []) counts.set(w, (counts.get(w) ?? 0) + 1);
  const common = new Set([...counts].filter(([, n]) => n > 1).map(([w]) => w));
  const left = [...doc.left];
  let used = 0;
  const ideas = [];

  for (const section of doc.sections) {
    const title = section.title || section.path.split(' › ').at(-1) || doc.title || name;
    const path = section.title ? section.path : section.path.split(' › ').slice(0, -1).join(' › ');
    const seen = new Set();
    // Split items that would not fit one page; a parent line is repeated so its sub-points keep their meaning.
    const items = section.items.flatMap((it) => {
      const { parts, kids } = linesOf(it);
      if (!kids.length && !it.more) return parts.map((p, i) => ({ num: i ? '' : it.num, lines: [p] }));
      const groups = [];
      if (parts.length > 8 || !kids.length) {
        for (let i = 0; i < parts.length; i += 10) groups.push({ num: i ? '' : it.num, lines: parts.slice(i, i + 10).map((p, k) => ({ ...p, run: k > 0 })) });
        if (!kids.length) return groups;
      }
      for (let i = 0; i < kids.length; i += 9) groups.push({ num: i ? '' : it.num, lines: [...parts.slice(-8), ...kids.slice(i, i + 9)].map((l, k) => (k ? l : { ...l, run: false })) });
      return groups;
    }).map((it) => ({ ...it, lines: it.lines.map((l) => withTerms(l, seen, common)) }));

    const half = (W - PAD * 2 - GAP) / 2, full = W - PAD * 2;
    const fits = (l) => l.terms.every(([a, b]) => measure(l.text.slice(a, b), SIZE, true) + 40 <= half - INNER * 2 - 8 - SIDE);
    const small = (it) => it.lines.length === 1 && !it.lines[0].chain && it.lines[0].text.length <= 95 && fits(it.lines[0]);
    const rows = [];
    for (let i = 0; i < items.length; i++) {
      const pair = !narrow && small(items[i]) && items[i + 1] && small(items[i + 1]);
      const group = pair ? [items[i], items[++i]] : [items[i]];
      rows.push(group.map((it, k) => ({ ...card(it, pair ? half : full, BANDS[(rows.length * 2 + k) % BANDS.length], measure, narrow), width: pair ? half : full, item: it })));
    }
    const pages = [[]];
    let h = 0;
    for (const row of rows) {
      const rh = Math.max(...row.map((c) => c.h)) + GAP;
      if (pages.at(-1).length && h + rh > MAX_H - 150) { pages.push([]); h = 0; }
      pages.at(-1).push(row);
      h += rh;
    }

    pages.forEach((p, i) => {
      const lines = p.flat().flatMap((c) => c.item.lines);
      if (ideas.length >= MAX_PICTURES) { left.push(...lines.map((l) => l.text)); return; }
      let svg, recall;
      try { ({ svg, recall } = clean(page({ title, path, part: pages.length > 1 ? `${i + 1} of ${pages.length}` : '' }, p, measure, { W, PAD }))); } catch { left.push(...lines.map((l) => l.text)); return; }
      const drawn = factsIn(svg, DOMParser);
      const wrong = drawn.filter((d) => !isCopied(d, source));
      if (wrong.length || drawn.length !== lines.length) { left.push(...lines.map((l) => l.text)); return; } // never show a line that isn't theirs
      used += lines.length;
      ideas.push({
        id: `i${ideas.length + 1}`, n: ideas.length + 1, title: pages.length > 1 ? `${title} (${i + 1} of ${pages.length})` : title,
        core: lines.map((l) => l.text).join(' '), shape: 'notes', why_shape: '', key_terms: recall, questions: p.flat().flatMap((c) => gaps(c.item.lines)).slice(0, 12),
        svg, recall, caption: '', hook: '', score: null, rounds: [], source: section.raw.join('\n'),
      });
    });
  }

  return {
    id: `d${Date.now().toString(36)}`, created: new Date().toISOString(), title: doc.title || ideas[0]?.title.replace(/ \(1 of \d+\)$/, '') || name,
    subject: name, focus: '', sourceNames: [name], model: '', made: 'notes', passAt: 0.8, ideas, links: [], overview: null, recall: {},
    coverage: { used, left },
  };
}
