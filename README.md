# StudyLens AI

Turns study notes into key concepts, flashcards, a four-level quiz and a spaced-repetition schedule, all inside the browser.

A static web app built for the Teens in AI Global Challenge 2027. It combines classical language processing with two small machine learning models that train on the device. No servers, no API keys, no external CDNs, and no data leaves the device.

## Live URL

https://aariv.xyz/studylens/

## Demo Video

https://youtu.be/7v59cZg_P9s

## Repository

https://github.com/draarivpatel-ui/studylens

## Features

### 1. Concept extraction (classical NLP)

- Tokenizer with stopword filtering, sublinear TF scaling (1 + log(tf)) and smoothed IDF: log((1 + N) / (1 + df)) + 1
- TextRank centrality over the sentence co-occurrence network, with damping, tolerance and iteration limits
- Concept ranking: 50% normalized TF-IDF plus 50% normalized TextRank
- Plural merging, so "molecule" and "molecules" are one concept, and "glycolysis" or "bias" are left alone
- Phrase merging for words that nearly always travel together, such as "Krebs cycle" and "Austria-Hungary"
- Extractive summary and an SVG concept map
- Definition rules ("X is a Y", "X refers to Y") that reject pronoun-led phrases such as "These weights"
- Cause and effect rules that keep the direction right. In "X because Y" and "X due to Y", Y is the cause. The nouns "causes" and "results" are not read as verbs

These are sentence rules, not a grammar parser. They miss relations that are worded in unusual ways.

### 2. On-device machine learning

Both models are logistic regressions trained by gradient descent in the browser. Weights start at zero and there is no randomness, so the same input gives the same model. They are not deep learning and there are no pretrained weights.

**Distractor model.** It trains itself on the text you paste using unbalanced logistic regression so outputs represent calibrated match probabilities. It hides a concept in a sentence and learns to tell the hidden concept from concepts that do not belong there. The five inputs are TF-IDF context similarity, co-occurrence strength (PMI), closeness in the text, how often the concept appears, and singular or plural fit. Wrong concepts that the model finds believable become the quiz options.

Evaluation uses strictly fold-local 4-fold cross-validation: raw sentences are partitioned into 4 folds first, then concept extraction, candidate distractor pools, TF-IDF vocabulary and statistics, and negative groups are constructed strictly inside each training fold with zero held-out leakage. Out-of-fold probabilities are scored with ROC AUC, Brier score, and 10-bin Expected Calibration Error (ECE). The deployed model used by the live quiz is fit separately on all sentences:

| Topic | Deployed examples | Held-out examples | Fold-local CV AUC | Cosine AUC | OOF Brier | OOF ECE (10-bin) |
|---|---|---|---|---|---|---|
| Cellular Respiration | 1,991 | 1,756 | 0.70 | 0.65 | 0.0366 | 0.0232 |
| Neural Networks | 1,972 | 1,506 | 0.71 | 0.60 | 0.0346 | 0.0159 |
| World War I Causes | 2,014 | 1,576 | 0.74 | 0.75 | 0.0353 | 0.0251 |
| Kinematics | 1,616 | 1,430 | 0.80 | 0.70 | 0.0305 | 0.0270 |

An AUC of 0.50 is guessing and 1.00 is perfect; Brier score and ECE are 0 when perfectly calibrated. These are modest scores from about 50 to 65 held-out hidden concepts per topic. The model beats plain cosine similarity on three topics and is about level on the fourth. The app computes and shows these live fold-local CV metrics, alongside deployed fit metadata, for any text you paste.

**Recall model.** It learns from your own review grades to predict which due cards you are most likely to miss, and puts those first. It never changes SM-2 dates. It stays off until there are 20 reviews with both recalled and missed cards. Before activation, a validation fit trained on the oldest 75% of reviews is evaluated on the newest 25% ("Out-of-sample temporal validation (oldest 75% -> newest 25%)"), reporting accuracy, majority baseline, Brier score, and 5-bin ECE. If it does worse than the majority baseline on the holdout, it stays off; if it passes, a separate deployed model is refitted on full review history and clearly labeled as distinct from the 75% validation fit.

### 3. Flashcards and quiz

- Up to 20 cloze cards, spread from the first sentence to the last. Each cloze blanks a single exact surface occurrence of the answer term (never multi-blank or mismatched inflections)
- Four levels: Recall, Comprehension, Application and Error Spotting
- Every question has 4 different options, one right answer, at most one blank, exact surface-form agreement, and a prompt that does not contain the answer. A question that cannot meet those rules is dropped, so very short texts give fewer questions
- Cards flip by click, Enter or Space; concept map nodes can be clicked or activated by keyboard to inspect scores, connections, and source context
- Four built-in topics: Cellular Respiration, Neural Networks, World War I Causes and Kinematics

### 4. SM-2 spaced repetition

- Intervals of 1 day, then 6 days, then previous interval times ease factor, rounded up, capped at 3650 days (10 years) so extreme review counts stay practical
- Exact published SM-2 (1987) ease factor update on all grades 0 to 5: EF' = max(1.3, EF + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)))
- After a failed review (grade 0 to 2): after updating the ease factor, repetitions reset to 0 and the interval becomes 1 day
- Not included: SM-2 also asks you to repeat cards graded below 4 again on the same day
- The forgetting curve (R = exp(-t / S), with elapsed time clamped non-negative so retrievability stays in [0, 1]) follows the card being reviewed or the one picked in the table. The curve, the mastery score (clamped to [0, 100]) and the 3650-day interval cap are StudyLens additions and are not part of SM-2

### 5. Saved progress

- Decks, schedules, review history and quiz answers are kept in localStorage and come back after a refresh
- JSON export and import. Importing keeps the newest review of each card, so an old backup cannot undo newer work
- Reset Progress clears the open deck and asks for a second click
- CSV export (RFC 4180, CRLF line endings) and Anki-compatible TSV export

### 6. Guided demo

Six steps, one for each tab. Each step opens its tab and runs that part of the app on a real passage.

## Architecture

```
index.html            Page with the 6-step workflow
styles.css            Light and dark themes, responsive, ink-friendly print
app.js                UI controller, concept map, forgetting curve, guided demo
sw.js                 Service worker: pages network first, versioned assets cache first
src/
  nlp.js              Tokenizer, TF-IDF, TextRank, concept merging, summary,
                      concept map, definitions, facts, cause and effect
  ml-classifier.js    Logistic regression, fold-local distractor CV, recall model, AUC, Brier, ECE
  quiz.js             Single-blank cloze cards, four quiz levels, question checks
  sm2.js              SM-2 scheduler, forgetting curve, mastery score
  storage.js          Saved progress, import checks, deck merging
  export.js           CSV, Anki TSV and JSON export, CSV parsing
  presets.js          Four built-in passages
tests/                535 tests in 10 files
scripts/check.js      Project checks
```

Each source module uses a UMD-lite pattern: it exports via `module.exports` under Node.js (for tests) and attaches to `window.StudyLens` in the browser. No build step is required.

## Usage

### Run tests

```
npm test
```

Uses the built-in Node.js test runner. Zero dependencies.

### Run project checks

```
npm run check
```

53 checks: JavaScript syntax, zero external runtime URLs, a 0-byte `.nojekyll`, required files, no unseeded randomness, no local file paths, no long dashes in the docs, and one version number shared by the page and the service worker.

### Run locally

Any static file server works. For example:

```
npx serve .
```

The service worker needs HTTPS or localhost.

### Deploy

Push to a GitHub Pages repository. For a release, raise `VERSION` in `sw.js` and the `?v=` numbers in `index.html` together. After the first visit the app works offline. The service worker only removes caches whose names start with `studylens-`, so other apps on the same domain are left alone.

## Test Coverage

535 tests across 10 files, all passing.

| Test File | Tests | Coverage |
|---|---|---|
| tests/quality.test.js | 126 | Four built-in topics and three pasted passages: zero multi-blank cloze questions, exact surface match, no leaked answers, 4 different options, no repeated prompts, card spread, exact causes and effects, concept merging, definition terms |
| tests/nlp.test.js | 109 | Tokenizer, TF-IDF, cosine similarity, TextRank, key terms, summary, map, extraction |
| tests/sm2.test.js | 83 | Published SM-2 (1987) EF update on grades 0 to 5, strict quality validation rejecting NaN, Infinity and non-numbers, intervals, rounding up, 3650-day interval cap, future-timestamp clamping, forgetting curve, clamped mastery [0, 100] |
| tests/export.test.js | 71 | CSV with CRLF, negative number preservation, formula-injection neutralization, lossless tag escaping round-trip for semicolons, backslashes, quotes and commas, Anki TSV, JSON |
| tests/quiz.test.js | 49 | Cards, term vectors, distractors, shuffle, quiz fields |
| tests/ml.test.js | 22 | Training, AUC, Brier score, ECE, zero-leakage fold-local CV, temporal recall validation parity, when each model stays off |
| tests/presets.test.js | 19 | Built-in passages |
| tests/shell.test.js | 28 | Service worker, page ids, mobile nav a11y and layout, 44px touch targets on mobile and desktop, studylens-v8 cache parity, interactive graph, graph hit targets, document Escape listener, WCAG AA text/placeholder (4.5:1) and non-text (3:1) contrast in both themes, --warning contrast in both themes, ink-friendly @media print palette that overrides dark mode, and the el() helper rendering falsy values |
| tests/integration.test.js | 16 | Full pipeline |
| tests/storage.test.js | 12 | Save, reload, import, merge, damaged data, future-timestamp rejection |

Tests use fixed timestamps, no network and no randomness.

## Design Decisions

### Why zero backend?

Running everything in the browser means the app works offline, notes stay on the device, and there is nothing to pay for or sign up to.

### Why deterministic?

Nothing uses unseeded randomness. TextRank and both models give the same result every run, and the option shuffle is seeded from the question. That makes results repeatable and testable.

### Why a trained model for wrong answers?

Random wrong answers are easy to rule out. Cosine similarity alone looks only at shared context. The model learns, for each text, how much weight to give context, position and grammar. Its test score is shown next to the quiz so you can judge it. Texts too short to train on fall back to cosine similarity.

### Why SM-2?

It is a well-known published schedule that is simple enough to implement exactly and check with tests.

## Browser Support

Any modern browser with ES2020 support. Responsive CSS targets both mobile (390px) and desktop (1280px) viewports, verified statically alongside the automated Node test suite (`npm test`) and project check suite (`npm run check`). A print stylesheet renders dark ink on white paper in both themes, hides interactive controls, and keeps concept maps, flashcards, quiz results and the review schedule legible on US Letter and A4. No build step.

## AI-Assisted Development Disclosure

StudyLens AI is a solo developer entry built with AI coding assistants. The developer set the goal and direction. The assistants wrote much of the code, tests and documentation, and also reviewed it. They had normal tool and network access while working. The finished app calls no AI service and makes no outside requests.

Correctness is checked by an automated suite: 535 tests (`npm test`) and 53 project checks (`npm run check`). TF-IDF, TextRank, cosine similarity, logistic regression and SM-2 are published methods.

## License

MIT. See [LICENSE](LICENSE).
