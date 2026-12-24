# sketch

**Open it and start: 8,500 study cards in seven subjects are already there. Paste your own notes and they become cards too.**

**[Open sketch](https://srvstav.github.io/sketch/)** · free, no account, nothing to set up

![The opening screen of sketch: seven subjects to pick from and a biology card asking what a definition is called](docs/home.png)

![Practising with your own notes: cards about glycolysis with three key terms hidden and blanks to fill in](docs/recall.png)

- **Ready when you arrive.** Biology, anatomy, chemistry, psychology, economics, sociology and US history, with
  definitions copied word for word from [OpenStax](https://openstax.org) textbooks. Each card links to its page.
- **Your notes, one step.** Paste text or drop a PDF anywhere on the page.
- **Nothing is made up.** No AI writes the cards. Your sentences are copied, then checked letter by letter against your
  notes. If your notes have a mistake, the cards have it too.
- **Nothing goes missing quietly.** Tables, code, and maths a PDF can't pass on are left out, and sketch lists them.
- **Close is not correct.** *Hypotonic* is not accepted for *hypertonic*, or 1915 for 1914. If your answer isn't the
  same, sketch shows both and you decide.
- **You do the remembering.** Terms you miss come back first, and reviews are spaced over 1, 3, 7, 16 and 35 days.
- **Your notes stay on your device.** PDFs are read in the browser too.

sketch is new and hasn't been tested with a class yet. If you try it on real notes,
[tell me what was confusing](https://github.com/srvstav/sketch/issues).

## From your notes

`src/notes.js` splits notes at headings and bullets and lays each point out as a card. Some rules it follows:

- A sub-point is never shown without the line it belongs to, and every card names its topic.
- Two lines are joined only when the second clearly continues the first. Otherwise your line break stays.
- Arrows appear only where your notes have one, and only when the chain can be read one way.
- In PDFs, powers and indices are kept (10⁻⁹, SO₄²⁻). Flattened fractions and roots are marked ⍰ and left out; you can
  fix the text before making the cards.

What it can't do: read scans, photos or handwriting, or tell you that your notes are wrong.

The tests build cards from 1,500 scrambled sets of awkward notes and check that no words were added or lost without
being listed.

## Draw with AI (optional)

This mode rewords your notes and picks a picture whose shape fits each idea. **It can get facts wrong**, so compare it
with your notes. It needs your own key, so it isn't on
the normal page: open [sketch/?ai](https://srvstav.github.io/sketch/?ai).

1. **Map.** The model reads the material and finds the 3–8 core ideas. For each one it picks a shape that matches its
   structure: a process becomes a machine, a trade-off a seesaw, an argument a road with a fork. It also writes
   5 exam-style questions per idea.
2. **Draw.** One SVG per idea, plus an overview map of the whole topic. Key terms are marked for recall practice.
   Five shapes (machine, cycle, journey, dominoes, building) are drawn by sketch itself from the words the model
   picks, so labels never collide and a free model draws as well as a paid one. Each step gets an icon (from 55,
   e.g. scissors for a split, battery for ATP made) and its key number on a badge; numbers are recall labels too. Other shapes are drawn by the model.
3. **Check.** A second call sees *only the rendered picture* and answers the questions. A grader marks the answers
   against the material. Below 80%, sketch redraws with a list of what was missing (up to 3 rounds) and keeps the best.
4. **Recall.** Labels go blank and you fill them in. With a key, close answers are checked for meaning by the model.
5. **Explain.** Say or type the idea as if to a friend who missed the class. sketch lists which key facts you covered,
   which you left out, and anything you got wrong. Without a key it checks which key terms you used.

This mode uses your own key: **Gemini** (free tier works: [aistudio.google.com/apikey](https://aistudio.google.com/apikey)), **Anthropic** or **OpenAI**. The key's format picks the provider. Your key and notes go only to that provider.

## Run it

```sh
npm install         # dev tools only: tests, e2e, CLI
npm run serve       # → http://localhost:8080
```

No build step. To host it, put the repo on any static host (GitHub Pages works). *See an example made
from notes* runs the same code on `examples/cellular-respiration/notes.md`.

## Measure it

```sh
npm test                                   # unit tests, including the copied-word-for-word checks
node scripts/e2e.mjs out/                  # real browser, stubbed API, screenshots into out/
node scripts/preview-scenes.js             # every drawn shape (and worst cases) → runs/preview/*.png
GEMINI_API_KEY=… node scripts/sketch.js notes.pdf --focus "BIO 101 midterm"   # or ANTHROPIC_API_KEY
                                           # real run → runs/<date>-<topic>/ with SVGs, deck.html, scores.json
                                           # --freeform: the model draws every SVG, for before/after comparisons
```

`scores.json` holds the picture-only score per idea and per round. Run the same material before and after a prompt
change to see if it helped. The real test is people: `examples/cellular-respiration/quiz.md` has the 4-student
recall test.

## Layout

```
index.html, styles.css   the app shell
src/notes.js             notes → cards, no AI: parse, pick key terms, lay out, check against the notes
src/ready.js             the opening card: pick a subject, what to ask next, progress
ready/*.json             textbook definitions, built by scripts/textbooks.mjs
src/pdf-text.js          text from a PDF, with powers, tables and fractions handled
src/prompts.js           system prompt, shape library, drawing rules, JSON schemas  ← the part to tune
src/pipeline.js          map → draw → check → redraw, per idea in parallel (model injected; no DOM)
src/scenes.js            the five drawn shapes + overview: words in, laid-out SVG out
src/model.js             picks Claude or Gemini from the key
src/llm.js               Claude call: cached source, structured output, adaptive thinking, refusal fallback
src/gemini.js            Gemini call (REST generateContent): JSON schema, thinking level, waits out rate limits
src/svg.js               allowlist SVG cleaner + blank-out
src/recall.js            which labels to hide, local answer grading
src/app.js               UI (home / run / deck)
src/files.js store.js render.js export.js   browser I/O
scripts/sketch.js          CLI + eval harness     scripts/e2e.mjs   browser test
examples/                notes behind the example, an older hand-drawn deck, summary and quiz for the recall test
```

## Gemini free tier

- Use a Flash model. Pro models had no free quota when tested (2026-10-20).
- Free calls are slow (10–60 s each) and rate-limited per minute; sketch waits and retries on its own.
- Daily limits reset at midnight Pacific time.

## Safety

- Pictures are cleaned with an allowlist (no scripts, foreign objects, external links or event handlers) and only
  ever shown through `<img>`, which never runs scripts. Imported decks are cleaned again.
- A strict Content-Security-Policy limits the page to its own files, esm.sh (the Claude SDK and pdf.js), Google Fonts, and the
  Anthropic and Gemini APIs.
- The judge call never sees your material, only the picture, so a picture can't pass by leaning on the text.

## Licence

The code is [MIT](LICENSE).

The definitions in `ready/` are from OpenStax textbooks (Biology 2e, Anatomy and Physiology 2e, Chemistry 2e,
Psychology 2e, Principles of Economics 3e, Introduction to Sociology 3e, U.S. History), © Rice University, under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Each file names the exact edition it came from. Newer editions
have a non-commercial licence and are not used. The wording is unchanged; entries with formulas, pictures or links are
left out. Access for free at openstax.org. OpenStax does not endorse sketch.
