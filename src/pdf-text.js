// Read the text layer of a PDF, in the browser. Loaded only when someone adds a PDF. Nothing is uploaded.
/** Put after text whose layout carried meaning that is now gone. Delete it in the text box to use the line anyway. */
export const LOST = '⍰';
const PDFJS = 'https://esm.sh/pdfjs-dist@6.5.438';
let lib;

async function load() {
  if (!lib) {
    const m = await import(PDFJS);
    lib = m.getDocument ? m : m.default;
    // Run it on this page: the security policy (rightly) blocks the blob: worker pdf.js would otherwise start.
    globalThis.pdfjsWorker = await import(`${PDFJS}/build/pdf.worker.min.mjs`);
  }
  return lib;
}

/** @returns {Promise<{ text: string, pages: number, emptyPages: number[] }>} */
export async function pdfText(bytes) {
  const pdf = await (await load()).getDocument({ data: bytes, isEvalSupported: false }).promise;
  const pages = [];
  for (let n = 1; n <= pdf.numPages; n++) pages.push(linesFrom((await (await pdf.getPage(n)).getTextContent()).items));
  const out = { text: joinPages(pages), pages: pdf.numPages, emptyPages: pages.flatMap((p, i) => (p.length ? [] : [i + 1])) };
  await pdf.destroy?.();
  return out;
}

const SUP = Object.fromEntries([...'0123456789+−-=()ni'].map((c, i) => [c, [...'⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁻⁼⁽⁾ⁿⁱ'][i]]));
/** A PDF only says "small and raised". Written flat, 10² becomes 102, so the raise has to be spelled out. */
const raise = (s) => { const t = s.trim(); return [...t].every((c) => SUP[c]) ? [...t].map((c) => SUP[c]).join('') : t.length > 1 ? `^(${t})` : `^${t}`; };
const lower = (s) => s.replace(/\d/g, (d) => '₀₁₂₃₄₅₆₇₈₉'[d]);

/** PDF text pieces → lines, in the order the file gives them (sorting by position would mix columns). */
export function linesFrom(items) {
  const lines = [];
  let cur = null;
  for (const it of items) {
    if (it.str == null) continue;
    const [a, b, , , x, y] = it.transform;
    if (Math.abs(b) > Math.abs(a) * 0.2) continue; // sideways text is a figure's label or a stamp in the margin, never a sentence
    const size = Math.hypot(it.transform[2], it.transform[3]) || it.height || 10;
    // A small shift is a subscript or superscript on the same line; a bigger one, or a jump back left, is a new line.
    const same = cur && Math.abs(y - cur.y) < Math.max(size, cur.size) * 0.55 && x >= cur.end - cur.size * 2;
    if (!same) { if (!it.str.trim()) continue; cur = { text: '', y, x, size, end: x, cells: [] }; lines.push(cur); }
    const gap = x - cur.end;
    // A wide hole means table cells or two columns side by side. Read straight across, they would say something false.
    if (it.str.trim() && gap > cur.size * 2.5 && cur.text.trim().length > 3) { cur.cells.push(cur.text); cur.text = ''; }
    // Printed over or far below what came before = a fraction. A power and an index may share a spot (SO₄²⁻) if a letter carries them.
    const over = it.str.trim() && cur.text.trim() && x < cur.end - cur.size * 0.25;
    const pair = size < cur.size * 0.85 && cur.carried && Math.abs(x - cur.carried) < cur.size * 0.3;
    if ((over && !pair) || (it.str.trim() && size < cur.size * 0.85 && y < cur.y - cur.size * 0.3)) cur.lost = true;
    const small = it.str.trim() && cur.text.trim() && size < cur.size * 0.85;
    if (cur.text && gap > cur.size * 0.18 && !/\s$/.test(cur.text) && !/^\s/.test(it.str)) cur.text += ' ';
    cur.carried = small && gap < cur.size * 0.18 && /[\p{L}\p{N})\]]$/u.test(cur.text) ? x : pair ? cur.carried : null;
    cur.text += small && y > cur.y + cur.size * 0.15 ? raise(it.str) : small && y < cur.y - cur.size * 0.04 ? lower(it.str) : it.str;
    if (it.str.trim() && size > cur.size) { cur.size = size; cur.y = y; }
    cur.end = Math.max(pair ? cur.end : 0, x + (it.width ?? 0));
  }
  // Fractions and roots lose their lines, so "s over t" comes out as loose letters. Mark them; the reader leaves marked points out.
  lines.forEach((l, i) => {
    const n = lines[i + 1];
    const stacked = n && Math.abs(n.y - l.y) < Math.max(n.size, l.size) * 0.95 && Math.max(n.x, l.x) - Math.min(n.end, l.end) < l.size * 3;
    if (stacked) l.lost = n.lost = true;
    if (/[√∑∫∏]/.test(l.text)) l.lost = true;
  });
  const tidy = (t) => t.replace(/\s+/g, ' ').trim();
  return lines.map((l) => ({ ...l, row: l.cells.length > 0, text: l.cells.length ? `| ${[...l.cells, l.text].map(tidy).join(' | ')} |` : tidy(l.text) + (l.lost && l.text.trim() ? ` ${LOST}` : '') })).filter((l) => l.text);
}

/** Lines → notes text: big lines become headings, gaps become blank lines, page numbers and running headers go. */
export function joinPages(pages) {
  const all = pages.flat();
  if (!all.length) return '';
  const chars = new Map();
  for (const l of all) { const s = Math.round(l.size); chars.set(s, (chars.get(s) ?? 0) + l.text.length); }
  const body = [...chars].sort((a, b) => b[1] - a[1])[0][0];
  const seen = new Map();
  for (const p of pages) for (const t of new Set([p[0], p.at(-1)].filter(Boolean).map((l) => l.text))) seen.set(t, (seen.get(t) ?? 0) + 1);
  const running = (l, p) => (l === p[0] || l === p.at(-1)) && (/^(?:page\s*)?\d{1,4}(?:\s*(?:\/|of)\s*\d{1,4})?$/i.test(l.text) || (seen.get(l.text) >= 3 && seen.get(l.text) >= pages.length / 2));
  const out = [];
  let prev = null;
  for (const p of pages) {
    let first = true;
    for (const l of p) {
      if (running(l, p)) continue;
      // A sentence that runs over the page edge is still one sentence.
      if (first && prev && !(!prev.heading && !/[.!?:]$/.test(prev.text) && /^\p{Ll}/u.test(l.text))) { out.push(''); prev = null; }
      first = false;
      const heading = !l.row && l.size > body * 1.18 && l.text.length <= 90 && /\p{L}/u.test(l.text);
      if (heading) {
        // A heading that wraps onto a second line is one heading.
        if (prev?.heading && Math.abs(prev.size - l.size) < 1) out[out.length - 1] += ` ${l.text}`;
        else out.push('', `## ${l.text}`);
      } else {
        if (prev && !prev.heading && prev.y - l.y > prev.size * 1.9) out.push('');
        out.push(l.text);
      }
      prev = { ...l, heading };
    }
  }
  const text = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  // "learn-⏎ing": drop the hyphen only when the paper also writes the word whole; otherwise it may be a real one.
  const words = new Set(text.toLowerCase().match(/\p{L}+/gu) ?? []);
  return text.replace(/(\p{L}+)-\n(\p{Ll}+)(\S*) ?/gu, (all, a, b, rest) => (words.has((a + b).toLowerCase()) ? `${a}${b}${rest}\n` : all)).replace(/\n{3,}/g, '\n\n').trim();
}

/** Some PDFs store letters as private codes; their text comes out as rubbish and must not be shown as fact. */
export const looksGarbled = (text) => {
  const bad = (text.match(/[\uFFFD\uE000-\uF8FF\u0000-\u0008\u000E-\u001F]/g) ?? []).length;
  const letters = (text.match(/[\p{L}\p{N}]/gu) ?? []).length;
  return bad > Math.max(3, text.length * 0.005) || letters < text.replace(/\s/g, '').length * 0.5;
};
