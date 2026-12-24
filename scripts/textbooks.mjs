// OpenStax glossaries → ready/*.json, word for word. Only editions published under CC BY 4.0 are used: later ones are
// non-commercial, but a Creative Commons licence can't be withdrawn from an edition that already carried it.
// Usage: node scripts/textbooks.mjs <dir>   where <dir>/<book> is a checkout of the repo at the commit below
//        (git fetch --depth 1 --filter=blob:none origin <commit>, folders modules/ and collections/ only)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { DOMParser } from 'linkedom';

const BOOKS = [
  ['biology-2e', 'Biology', 'osbooks-biology-bundle', 'ce66bceda29ef1ce4d4a178e072af4b735e70b84'],
  ['anatomy-and-physiology-2e', 'Anatomy', 'osbooks-anatomy-physiology', '7d142c477b7324d24c05ca65d850fafef561e55d'],
  ['chemistry-2e', 'Chemistry', 'osbooks-chemistry-bundle', '7d41ed008e9b83a6690c09c26a16f63f96046ec0'],
  ['psychology-2e', 'Psychology', 'osbooks-psychology', 'e91efc4674c71be3c9b13b16766078dfafa06ebb'],
  ['principles-economics-3e', 'Economics', 'osbooks-principles-economics-bundle', '1a5128dd299708e9a59eb38941b1ff1410bc1e63'],
  ['introduction-sociology-3e', 'Sociology', 'osbooks-introduction-sociology', 'cb424bc47ff1be02df7cff71d7e8d9ead113ba3c'],
  ['us-history', 'US History', 'osbooks-us-history', 'ec99b9ad7e897c7f38339f0a32cde8d6f193d741'],
];
const SUP = Object.fromEntries([...'0123456789+−–-n'].map((c, i) => [c, [...'⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁻⁻ⁿ'][i]]));
const OK = new Set(['emphasis', 'term', 'sub', 'sup', 'foreign', 'newline']);
const kids = (el) => [...el.childNodes];
const name = (el) => el.localName ?? el.nodeName?.toLowerCase();

/** Plain text, or null when it holds something plain text can't say (maths, pictures, links). */
function words(el) {
  let out = '';
  for (const n of kids(el)) {
    if (n.nodeType === 3) { out += n.textContent; continue; }
    if (n.nodeType !== 1) continue;
    if (!OK.has(name(n))) return null;
    const t = words(n);
    if (t == null) return null;
    if (name(n) === 'sup') { if (![...t.trim()].every((c) => SUP[c])) return null; out += [...t.trim()].map((c) => SUP[c]).join(''); }
    else if (name(n) === 'sub') out += t.replace(/\d/g, (d) => '₀₁₂₃₄₅₆₇₈₉'[d]);
    else out += name(n) === 'newline' ? ' ' : t;
  }
  return out;
}
const tidy = (s) => s?.replace(/\s+/g, ' ').trim();
const parse = (path) => new DOMParser().parseFromString(readFileSync(path, 'utf8'), 'text/xml');
const child = (el, tag) => kids(el).find((k) => k.nodeType === 1 && k.nodeName.toLowerCase() === tag);

const dir = process.argv[2];
mkdirSync(new URL('../ready/', import.meta.url), { recursive: true });
const index = [];
for (const [slug, subject, repo, commit] of BOOKS) {
  const col = parse(`${dir}/${slug}/collections/${slug}.collection.xml`);
  const licence = col.getElementsByTagName('md:license')[0].getAttribute('url');
  if (!/creativecommons\.org\/licenses\/by\/4\.0/.test(licence)) throw new Error(`${slug}: ${licence}`);
  const book = tidy(col.getElementsByTagName('md:title')[0].textContent);
  const site = tidy(col.getElementsByTagName('md:slug')[0]?.textContent) || slug;
  const chapters = [];
  let skipped = 0;
  // A chapter is a group that holds modules directly.
  for (const group of col.getElementsByTagName('col:subcollection')) {
    const mods = kids(child(group, 'col:content')).filter((k) => k.nodeName.toLowerCase() === 'col:module');
    if (!mods.length) continue;
    const cards = [], seen = new Set();
    for (const m of mods) for (const d of parse(`${dir}/${slug}/modules/${m.getAttribute('document')}/index.cnxml`).getElementsByTagName('definition')) {
      const term = child(d, 'term'), meaning = kids(d).filter((k) => k.nodeName.toLowerCase() === 'meaning');
      const t = term && tidy(words(term)), w = meaning.length === 1 ? tidy(words(meaning[0])) : null;
      if (!t || !w || w.length < 12 || w.length > 320 || seen.has(t.toLowerCase())) { skipped++; continue; }
      seen.add(t.toLowerCase());
      cards.push([t, w]);
    }
    chapters.push({ n: chapters.length + 1, title: tidy(child(group, 'md:title').textContent), cards });
  }
  const full = chapters.filter((c) => c.cards.length >= 4);
  const total = full.reduce((n, c) => n + c.cards.length, 0);
  const meta = { slug, subject, book, site, commit: `https://github.com/openstax/${repo}/tree/${commit}`, licence: 'CC BY 4.0' };
  writeFileSync(new URL(`../ready/${slug}.json`, import.meta.url), JSON.stringify({ ...meta, chapters: full }));
  index.push({ slug, subject, chapters: full.length, cards: total });
  console.log(subject.padEnd(13), `${full.length}/${chapters.length} chapters`, `${total} cards`, `${skipped} left out`, '|', site, '|', full.slice(0, 3).map((c) => `${c.n} ${c.title}`).join('; '));
}
writeFileSync(new URL('../ready/index.json', import.meta.url), JSON.stringify(index));
