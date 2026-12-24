// Browser end-to-end check with a stubbed Claude API. Needs network for esm.sh + fonts.
// Usage: node scripts/e2e.mjs [outDir]   (serves the repo on a random port)
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = process.argv[2] ?? '.';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
const server = createServer(async (req, res) => {
  let path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  if (path.endsWith('/')) path += 'index.html';
  try {
    const body = await readFile(join(root, path));
    res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(body);
  } catch { res.writeHead(404).end(); }
}).listen(0);
const base = `http://localhost:${server.address().port}/`;

const svg = (t) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800"><rect width="1200" height="800" fill="#FBF7EE"/><circle cx="600" cy="400" r="200" fill="#2B6CB0" fill-opacity="0.2" stroke="#1B1A17" stroke-width="6"/><text x="600" y="380" font-size="40" text-anchor="middle" data-recall="true">${t}</text><text x="600" y="460" font-size="28" text-anchor="middle" data-recall="true">Second label</text><script>alert(1)</script></svg>`;
// A template scene: sketch draws it in code, so the model never writes this idea's SVG.
const scene = (first) => ({
  steps: [{ label: first, note: 'Light splits water', handoff: 'ATP + NADPH', icon: 'sun', stat: '' }, { label: 'ATP synthase', note: 'Makes ATP', handoff: '', icon: 'gear', stat: '+3 ATP' }],
  start: 'Light', end: 'ATP', center: '', pitfall: { after: -1, text: '' }, hook: { at: 0, text: 'A solar panel stack' },
});
let grades = 0;
// Accepts both request shapes: Claude (output_config + messages) and Gemini (generationConfig + contents).
const schemaOf = (b) => b.output_config?.format.schema ?? b.generationConfig?.responseJsonSchema ?? b.text.format.schema;
const partsOf = (b) => b.messages?.[0].content
  ?? b.contents?.[0].parts.map((p) => (p.inlineData ? { type: 'image' } : { type: 'text', text: p.text }))
  ?? b.input[0].content.map((p) => (p.type === 'input_image' ? { type: 'image' } : { type: 'text', text: p.text }));
function answer(body) {
  const props = Object.keys(schemaOf(body).properties);
  if (props.includes('ideas')) return { title: 'Photosynthesis', subject: 'Biology', ideas: [
    { id: 'i1', title: 'Light reactions', core: 'c', shape: 'machine', why_shape: 'a factory line', key_terms: ['Thylakoid'], questions: [{ q: 'Where?', answer: 'Thylakoid' }, { q: 'Makes?', answer: 'ATP' }], scene: scene('Thylakoid') },
    { id: 'i2', title: 'Calvin cycle', core: 'c', shape: 'cycle', why_shape: 'it loops', key_terms: ['Stroma'], questions: [{ q: 'Where?', answer: 'Stroma' }, { q: 'Fixes?', answer: 'CO2' }] },
  ], links: [{ from: 'i1', to: 'i2', label: 'ATP + NADPH' }] };
  if (props.includes('scene') && !props.includes('ideas')) return { scene: scene('Thylakoid membrane') };
  if (props.includes('svg')) return { svg: svg(/Idea: (.*)/.exec(partsOf(body).at(-1).text)?.[1] ?? 'Overview'), caption: 'A caption.', hook: 'A hook.' };
  if (props.includes('answers')) {
    if (partsOf(body)[0].type !== 'image') throw new Error('judge did not get an image');
    return { answers: ['a', 'b'] };
  }
  if (props.includes('facts')) return { facts: [{ covered: true, note: 'said it' }, { covered: false, note: 'left out' }], wrong: ['ATP is not made in the stroma.'], next: 'Say where each step happens.' };
  if (props.includes('fix')) { grades++; return { results: [{ correct: true, note: '' }, { correct: grades > 1, note: grades > 1 ? '' : 'missing' }], fix: 'add it' }; }
  return { results: partsOf(body).at(-1).text.split('Hidden label').slice(1).map(() => ({ correct: true, feedback: 'close enough' })) };
}
const sse = (obj) => {
  const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  return [
    ev('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, usage: { input_tokens: 1200, cache_read_input_tokens: 900, output_tokens: 0 } } }),
    ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }),
    ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: JSON.stringify(obj) } }),
    ev('content_block_stop', { index: 0 }),
    ev('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 400 } }),
    ev('message_stop', {}),
  ].join('');
};

const browser = await chromium.launch();
const problems = [];
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const page = await ctx.newPage();
page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
page.on('dialog', (d) => { problems.push(`dialog: ${d.message()}`); d.dismiss(); });
const seen = [];
await page.route('https://api.anthropic.com/**', async (route) => {
  const req = route.request();
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' } });
  const body = req.postDataJSON();
  seen.push({ headers: req.headers(), body });
  await new Promise((r) => setTimeout(r, 150));
  route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' }, body: sse(answer(body)) });
});

await page.exposeFunction('__toast', (t) => console.log(`   toast: ${t}`));
await page.addInitScript(() => new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => n.classList?.contains('toast') && window.__toast(n.textContent)))).observe(document, { childList: true, subtree: true }));
await page.reload();
const step = async (name, fn) => { await fn(); await page.screenshot({ path: join(out, `${name}.png`) }); console.log('✓', name); };

await step('1-home', () => page.goto(base, { waitUntil: 'networkidle' }));
// The normal page never asks for, or mentions, a key or settings.
const noKey = async (where) => { const t = await page.locator('body').innerText(); if (/\bkey\b(?! (?:terms|facts))|settings|\bAPI\b|Draw with AI|Gemini|OpenAI/i.test(t)) problems.push(`${where} mentions a key: ${/.{0,30}(?:\bkey\b(?! (?:terms|facts))|settings|API|Draw with AI|Gemini|OpenAI).{0,30}/i.exec(t)?.[0]}`); };
await noKey('home');
await step('1b-ready-card', async () => {
  // Useful with nothing added: a card is there, it hides its answer, and marking it moves on.
  const first = await page.locator('.flash .meaning').textContent();
  if (await page.locator('.flash .term').textContent()) problems.push('the answer shows before it is asked for');
  await page.getByRole('button', { name: 'Show answer' }).click();
  if (!(await page.locator('.flash .term').textContent())) problems.push('no answer shown');
  await page.screenshot({ path: join(out, '1b-answer.png') });
  await page.getByRole('button', { name: 'I knew it' }).click();
  if (await page.locator('.flash .meaning').textContent() === first) problems.push('the same card came straight back');
  if (!/^1 of/.test(await page.locator('.under span').textContent())) problems.push('progress was not counted');
  await page.getByRole('button', { name: 'Chemistry' }).click();
  await page.locator('.credit', { hasText: 'Chemistry 2e' }).waitFor();
  await page.reload({ waitUntil: 'networkidle' });
  if (!(await page.locator('.credit').textContent()).includes('Chemistry 2e')) problems.push('the chosen subject was forgotten');
});
await step('1c-ready-chapter', async () => {
  await page.getByText('See the whole chapter').click();
  await page.getByText('Copied word for word').waitFor();
  await noKey('ready deck');
  await page.locator('[data-go=home]').click();
});
await step('1d-paste-anywhere', async () => {
  await page.evaluate(() => { const d = new DataTransfer(); d.setData('text/plain', '# Osmosis\nWater moves through a partially permeable membrane.\nIt needs no energy.'); document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true })); });
  await page.getByText('Copied from your notes.').waitFor();
  await page.locator('[data-go=home]').click();
});
await step('2-example', async () => { await page.getByText('See an example made from notes').click(); await page.getByRole('heading', { name: /Cellular respiration/ }).waitFor(); });
await step('3-example-idea', async () => { await page.keyboard.press('ArrowRight'); await page.getByRole('heading', { name: /Glycolysis/ }).waitFor(); });
await step('4-recall', async () => { await page.keyboard.press('2'); await page.getByRole('button', { name: 'Check' }).waitFor(); });
await step('5-recall-checked', async () => {
  const inputs = page.locator('.blanks input');
  await inputs.first().waitFor();
  const n = await inputs.count();
  if (n < 2) problems.push(`example recall shows ${n} blanks`);
  for (let i = 0; i < n; i++) await inputs.nth(i).fill('no idea');
  await page.getByRole('button', { name: 'Check' }).click();
  await page.locator('.tally').waitFor();
  // Close answers are the student's call, and nothing is recorded until they decide.
  const pending = await page.getByRole('button', { name: /: different answer$/ }).count();
  if (pending !== n) problems.push(`${pending} answers left for the student to judge, expected ${n}`);
  await page.getByRole('button', { name: /: same answer$/ }).first().click();
  await page.getByRole('button', { name: /: different answer$/ }).first().click();
  if (await page.locator('.result.right').count() !== 1 || await page.locator('.result.wrong').count() !== 1) problems.push('self-marking gave the wrong tally');
});
await noKey('before 6-quiz');
await step('6-quiz', async () => { await page.getByRole('tab', { name: /Questions/ }).click(); await page.locator('.quiz').waitFor(); });
const explain = async () => {
  await page.keyboard.press('4');
  await page.getByLabel('Your explanation').fill('Glycolysis happens in the cytoplasm and splits glucose into two pyruvate, making a net two ATP and two NADH.');
  await page.getByRole('button', { name: 'Check' }).click();
  await page.locator('.told').waitFor();
};
await noKey('before 6b-explain-no-key');
await step('6b-explain-no-key', async () => {
  await explain();
  if (!(await page.locator('.facts input[type=checkbox]').count())) problems.push('explain without a key shows no self-check list');
});

// notes → pictures with no key, from pasted text and from a real PDF; nothing may leave the device
const sent = [];
page.on('request', (q) => { if (q.method() !== 'GET') sent.push(q.url()); });
await noKey('before 6c-notes-no-key');
await step('6c-notes-no-key', async () => {
  await page.locator('[data-go=home]').click();
  await page.getByLabel('Paste notes').fill('# Osmosis\n- Water moves through a **partially permeable** membrane.\n- It does not need energy.\n\n| a | b |\n');
  await page.getByRole('button', { name: 'Make cards' }).click();
  await page.getByText('Copied from your notes.').waitFor();
  if (!(await page.getByText('1 thing was left out of this deck').count())) problems.push('a left-out table row was not reported');
});
await noKey('before 6d-pdf-no-key');
await step('6d-pdf-no-key', async () => {
  const maker = await browser.newPage();
  await maker.setContent(`<style>body{font:12pt Helvetica}h1{font-size:22pt}.b{break-before:page}</style><h1>Membrane transport</h1><p>Osmosis is the net movement of water through a partially permeable membrane. It does not need energy from CO<sub>2</sub> or ATP, and it carries on until both sides have the same water potential.</p><ul><li>Hypotonic: cells swell</li><li>Hypertonic: cells do not swell</li></ul><h1 class="b">Clotting</h1><p>prothrombin → thrombin → fibrin</p><p>A membrane is about 10<sup>−9</sup> m thick.</p><p>Mean speed is always <math><mfrac><mi>s</mi><mi>t</mi></mfrac></math> over the journey.</p><table><tr><td style='width:200px'>Warfarin</td><td>5 mg</td></tr></table>`);
  const buffer = await maker.pdf({ format: 'A4' });
  await maker.close();
  await page.locator('[data-go=home]').click();
  await page.locator('input[type=file]').first().setInputFiles({ name: 'lecture.pdf', mimeType: 'application/pdf', buffer });
  // Dropping the file is enough: no button.
  await page.getByRole('heading', { name: /Membrane transport/ }).waitFor();
  const core = await page.evaluate(() => JSON.parse(localStorage.getItem('sketch:decks:v1'))[0].ideas.map((i) => i.core).join(' '));
  for (const want of ['CO₂ or ATP', 'about 10⁻⁹ m', 'Hypertonic: cells do not swell', 'prothrombin → thrombin → fibrin']) if (!core.includes(want)) problems.push(`pdf lost: ${want}`);
  if (/Mean speed|Warfarin/.test(core)) problems.push('pdf: a fraction or a table row was shown as if it were a sentence');
  const left = await page.evaluate(() => JSON.parse(localStorage.getItem('sketch:decks:v1'))[0].coverage.left.join(' '));
  if (!/Mean speed/.test(left) || !/Warfarin/.test(left)) problems.push(`pdf: left out without saying so: ${left}`);
  await page.getByRole('button', { name: 'Correct the text' }).click();
  const box = page.getByLabel('Paste notes');
  const text = await box.inputValue();
  console.log(`   pdf text: ${JSON.stringify(text)}`);
  await box.fill(text.replace('Warfarin ⍰', 'Warfarin dose'));
  await page.screenshot({ path: join(out, '6d-correct.png') });
  await page.getByRole('button', { name: 'Make cards' }).click();
  await page.getByText('Copied from your notes.').waitFor();
  const now = await page.evaluate(() => JSON.parse(localStorage.getItem('sketch:decks:v1')).filter((d) => d.subject === 'Your notes' && d.title === 'Membrane transport').map((d) => d.ideas.map((i) => i.core).join(' ')));
  if (now.length !== 1 || !now[0].includes('Warfarin dose')) problems.push(`correcting the text: ${now.length} decks`);
});
await noKey('pdf deck');
if (sent.length) problems.push(`notes mode sent something: ${sent}`);

// full run with a stubbed API
await page.goto(`${base}?ai`, { waitUntil: 'networkidle' });
await page.getByRole('button', { name: 'Key & settings' }).click();
await page.locator('input[name=key]').fill('sk-ant-e2e-test');
await page.getByRole('button', { name: 'Save' }).click();
await page.getByLabel('Paste notes').fill('Photosynthesis turns light into sugar. Light reactions in the thylakoid make ATP; the Calvin cycle in the stroma fixes CO2.');
await page.getByLabel('Exam focus').fill('Bio midterm');
await step('7-running', async () => { await page.getByRole('button', { name: 'Draw with AI' }).click(); await page.getByText('Light reactions').first().waitFor(); });
await step('8-deck', async () => { await page.locator('.deck').waitFor({ timeout: 30000 }); });
await step('9-deck-idea', async () => { await page.keyboard.press('ArrowRight'); await page.locator('details.check-log').waitFor(); await page.locator('details.check-log summary').click(); });
await step('10-recall-model-graded', async () => {
  await page.keyboard.press('2');
  const inputs = page.locator('.blanks input');
  await inputs.first().waitFor();
  const n = await inputs.count();
  for (let i = 0; i < n; i++) await inputs.nth(i).fill('something rather different');
  await page.getByRole('button', { name: 'Check' }).click();
  await page.locator('.tally').waitFor();
});

await step('11-explain-model-graded', async () => {
  await explain();
  const tally = await page.locator('.told .tally').textContent();
  if (tally !== '1/2 key facts') problems.push(`explain tally: ${tally}`);
  if (!(await page.getByText('ATP is not made in the stroma.').count())) problems.push('explain did not list the false statement');
});

// spaced review: a missed label is due now, so the home page offers it
await step('12-review-due', async () => {
  await page.locator('[data-go=home]').click();
  await page.getByRole('button', { name: /^Review \d+/ }).first().click();
  await page.locator('.blanks input').first().waitFor();
});

// layout checker on a picture with known problems
const issues = await page.evaluate(async () => {
  const { findLayoutIssues } = await import('./src/render.js');
  return findLayoutIssues('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800" width="1200" height="800"><text x="100" y="100" font-size="28">Hidden</text><rect x="90" y="70" width="220" height="40" fill="#000"/><text x="400" y="300" font-size="28">Mitochondria</text><text x="420" y="305" font-size="28">Cytoplasm</text><rect x="600" y="600" width="200" height="60" fill="#FD3"/><text x="620" y="640" font-size="24">Fine</text></svg>');
});
if (issues.length !== 2) problems.push(`layout check found ${JSON.stringify(issues)}`);

// same flow on a Gemini key
const gemini = [];
await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
  const body = route.request().postDataJSON();
  gemini.push({ headers: route.request().headers(), body });
  route.fulfill({ status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }, body: JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(answer(body)) }] } }], usageMetadata: { promptTokenCount: 500, candidatesTokenCount: 100 } }) });
});
grades = 0;
await page.locator('[data-go=home]').click();
await page.getByRole('button', { name: 'Key & settings' }).click();
await page.locator('input[name=key]').fill('AQ.e2e-gemini');
if (!(await page.locator('select[name=model]').inputValue()).startsWith('gemini')) problems.push('model list did not switch to Gemini');
await page.getByRole('button', { name: 'Save' }).click();
await page.getByLabel('Paste notes').fill('Gemini run: photosynthesis notes.');
await step('11-gemini-deck', async () => { await page.getByRole('button', { name: 'Draw with AI' }).click(); await page.locator('.deck').waitFor({ timeout: 30000 }).catch(async () => problems.push(`gemini run did not finish; toasts: ${await page.locator('.toast').allTextContents()} | page: ${(await page.locator('main').innerText()).slice(0, 300)}`)); });
if (!gemini.length) problems.push('no Gemini calls');
if (gemini.some((g) => g.headers['x-goog-api-key'] !== 'AQ.e2e-gemini')) problems.push('Gemini key header missing');
console.log(`gemini calls: ${gemini.length}`);

// same flow on an OpenAI key
const openai = [];
await page.route('https://api.openai.com/**', async (route) => {
  if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
  const body = route.request().postDataJSON();
  openai.push({ headers: route.request().headers(), body });
  route.fulfill({ status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }, body: JSON.stringify({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(answer(body)) }] }], usage: { input_tokens: 300, output_tokens: 50 } }) });
});
grades = 0;
await page.locator('[data-go=home]').click();
await page.getByRole('button', { name: 'Key & settings' }).click();
await page.locator('input[name=key]').fill('sk-proj-e2e');
if ((await page.locator('#provider').textContent()) !== 'Detected: OpenAI') problems.push('provider badge wrong');
await page.getByRole('button', { name: 'Save' }).click();
await page.getByLabel('Paste notes').fill('OpenAI run: photosynthesis notes.');
await step('12-openai-deck', async () => { await page.getByRole('button', { name: 'Draw with AI' }).click(); await page.locator('.deck').waitFor({ timeout: 30000 }).catch(async (e) => { problems.push(`openai run did not finish; toasts: ${await page.locator('.toast').allTextContents()}`); }); });
if (!openai.length || openai.some((o) => o.headers.authorization !== 'Bearer sk-proj-e2e')) problems.push('OpenAI calls missing or wrong auth');
console.log(`openai calls: ${openai.length}`);

// mobile
const m = await browser.newPage({ viewport: { width: 390, height: 844 } });
m.on('pageerror', (e) => problems.push(`mobile pageerror: ${e.message}`));
await m.goto(base, { waitUntil: 'networkidle' });
await m.screenshot({ path: join(out, '13-mobile-home.png'), fullPage: true });
if (await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) problems.push('mobile home: wider than the screen');
await m.getByText('See an example made from notes').click();
await m.getByRole('heading', { name: /Cellular respiration/ }).waitFor();
await m.screenshot({ path: join(out, '14-mobile-deck.png'), fullPage: true });
const overflow = await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
if (overflow) problems.push('mobile: horizontal scroll');

// assertions on what was sent
const judge = seen.filter((s) => 'answers' in schemaOf(s.body).properties);
if (!judge.length) problems.push('no judge calls');
if (judge.some((s) => JSON.stringify(s.body).includes('Photosynthesis turns light'))) problems.push('judge saw the source');
if (seen.some((s) => s.headers['anthropic-dangerous-direct-browser-access'] !== 'true')) problems.push('missing browser header');
if (seen.some((s) => s.headers['x-api-key'] !== 'sk-ant-e2e-test')) problems.push('wrong key header');
const drawn = await page.evaluate(() => JSON.parse(localStorage.getItem('sketch:decks:v1'))?.[0]);
if (!drawn || drawn.ideas.some((i) => i.svg.includes('script'))) problems.push('saved deck missing or unsanitized');
console.log(`api calls: ${seen.length} (judge ${judge.length})`);

await browser.close();
server.close();
if (problems.length) { console.error('PROBLEMS:\n' + problems.join('\n')); process.exit(1); }
console.log('e2e ok');
