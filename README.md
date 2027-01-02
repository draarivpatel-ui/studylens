# StudyLens AI

Cramming can get you through the test. What do you still know a week later? Paste your notes and see.

Cramming the night before can get you through a test. How much do you still know a week later?

Try it. Open https://aariv.xyz/studylens/, press Cellular Respiration, then Analyze with NLP Engine. The sample lesson becomes 20 flashcards. Then go to Review, open the Exam-Day Retention Simulator and choose 14 Days. In the model, cramming leaves you with about 77 of 100 cards on test day and 12 a week later. Spreading the reviews out gives about 91, and then 81. It also takes more work, 78 card reviews over 9 days. Fourteen days is one of the better cases. With only 7 days or with 30, about 64 cards are left a week later.

These numbers come from a memory formula. They were not measured on real students.

Turns study notes into key concepts, flashcards, a four-level quiz and a spaced-repetition schedule, all inside the browser.

StudyLens AI aligns with UN Sustainable Development Goal 4 (Quality Education) under the AI for Education & Access to Learning track: it gives every student a free, offline, no-account AI study system that runs entirely in the browser, because practice testing and spaced review should not require a paid subscription or a server.

A static web app for turning study notes into concept maps, flashcards, quizzes, and SM-2 review schedules. It combines classical language processing with two small machine learning models that train on the device. No servers, no API keys, no external CDNs, and no data leaves the device.

## Live URL

https://aariv.xyz/studylens/

## Demo Video

https://youtu.be/gXz3xRhdafk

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

An AUC of 0.50 is guessing and 1.00 is perfect; Brier score and ECE are 0 when perfectly calibrated. These are modest scores from about 50 to 65 held-out hidden concepts per topic. The model beats plain cosine similarity on three topics and sits a tiny bit behind on World War I Causes (0.74 against 0.75). The app computes and shows these live fold-local CV metrics, alongside deployed fit metadata, for any text you paste.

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
- The forgetting curve (R = exp(-t / S), with elapsed time clamped non-negative so retrievability stays in [0, 1]) follows the card being reviewed or the one picked in the table. A card that has never been studied shows 0% retrievability with a "Not yet studied" label, matching the exam simulator, instead of a misleading decay from 100%. The curve, the mastery score (clamped to [0, 100]) and the 3650-day interval cap are StudyLens additions and are not part of SM-2

### 5. Exam-day retention simulator

Open "Exam-Day Retention Simulator: SM-2 vs Cramming" at the end of the Review step. Pick an exam 7, 14, 21 or 30 days away, and the app plays its own SM-2 scheduler forward over a copy of your deck and compares it with studying once and stopping.

- The chart shows both retention curves and the cards due each day. Click a day in the chart, or use the Review Days buttons, for its exact workload, misses and next intervals
- "Simulate Missed 3-Day Streak" skips three study days and shows the drop, the lapsed cards SM-2 restarts, and the extra reviews
- It never changes your real schedule or saved progress

Results for a new 20-card deck, with a peak load of 20 cards a day:

| Exam countdown | Single pass, exam day (%) | SM-2, exam day (%) | SM-2 card reviews | With missed streak, exam day (%) | Reviews with streak | SM-2 a week after the exam (%) |
|---|---|---|---|---|---|---|
| 7 days | 15.5 | 82.9 | 50 | 82.9 | 66 | 65.0 |
| 14 days | 2.4 | 91.2 | 78 | 84.4 | 104 | 81.4 |
| 21 days | 0.4 | 87.3 | 82 | 82.4 | 134 | 80.3 |
| 30 days | under 0.1 | 83.0 | 116 | 79.1 | 201 | 63.7 |

**This is a deterministic planning model, not a measured student memory trial.** Its rules are:

- Recall decays as R(t) = exp(-t / S) for every plan. S is the stability used by the app's forgetting curve, max(1, interval x ease x (1 + 0.5 x repetitions)) days, so a new card studied once has S = 3.75 days. This S is a StudyLens formula and was not fitted to student data
- The first study is graded 4. On later reviews the model's own recall chance sets how many cards lapse (grade 2), spread evenly across the deck, and the rest are graded 4. A card that is never missed follows the intervals 1, 6, 15 and 38 days
- Retention is measured on exam day before any review

The spaced plan takes more reviews than the single pass (20). Cramming the night before is also shown. It models at 76.6% on exam day, then 11.8% a week later. In the 7-day countdown the missed streak costs 16 extra reviews but ends level with the on-time plan, because the catch-up reviews fall close to the exam.

### 6. Saved progress

- Decks, schedules, review history and quiz answers are kept in localStorage and come back after a refresh
- JSON export and import. Importing keeps the newest review of each card, so an old backup cannot undo newer work
- Reset Progress clears the open deck and asks for a second click
- CSV export (RFC 4180, CRLF line endings) and Anki-compatible TSV export

### 7. Guided demo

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
  exam-sim.js         Exam-day simulator: SM-2 plan, single pass, missed streak
  storage.js          Saved progress, import checks, deck merging
  export.js           CSV, Anki TSV and JSON export, CSV parsing
  presets.js          Four built-in passages
tests/                631 tests in 11 files
scripts/check.js      Project checks
scripts/countdown-sweep.js  Reproduces the 4-countdown (7, 14, 21, 30 days) simulator sweep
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

58 checks: JavaScript syntax, zero external runtime URLs, a 0-byte `.nojekyll`, required files, no unseeded randomness, no local file paths, no long dashes in the docs, and one version number shared by the page and the service worker.

### Run locally

Any static file server works. For example:

```
npx serve .
```

The service worker needs HTTPS or localhost.

### Deploy

Push to a GitHub Pages repository. For a release, raise `VERSION` in `sw.js` and the `?v=` numbers in `index.html` together. After the first visit the app works offline. The service worker only removes caches whose names start with `studylens-`, so other apps on the same domain are left alone.

## Test Coverage

631 tests across 11 files, all passing. Reproduce the four countdown rows with `node scripts/countdown-sweep.js`.

| Test File | Tests | Coverage |
|---|---|---|
| tests/quality.test.js | 126 | Four built-in topics and three pasted passages: zero multi-blank cloze questions, exact surface match, no leaked answers, 4 different options, no repeated prompts, card spread, exact causes and effects, concept merging, definition terms |
| tests/nlp.test.js | 109 | Tokenizer, TF-IDF, cosine similarity, TextRank, key terms, summary, map, extraction |
| tests/sm2.test.js | 119 | Published SM-2 (1987) EF update on grades 0 to 5, strict quality validation rejecting NaN, Infinity and non-numbers, intervals, rounding up, 3650-day interval cap, future-timestamp clamping, forgetting curve with never-studied cards honestly at 0 retrievability (matching the exam simulator) and studied cards unchanged, clamped mastery [0, 100], non-finite lastReview and negative or non-finite interval guards |
| tests/export.test.js | 76 | CSV with CRLF, negative number preservation, formula-injection neutralization including full-width triggers (U+FF1D, U+FF0B, U+FF0D, U+FF20), lossless tag escaping round-trip for semicolons, backslashes, quotes and commas, Anki TSV, JSON |
| tests/quiz.test.js | 49 | Cards, term vectors, distractors, shuffle, quiz fields |
| tests/ml.test.js | 22 | Training, AUC, Brier score, ECE, zero-leakage fold-local CV, temporal recall validation parity, when each model stays off |
| tests/exam-sim.test.js | 42 | Exam simulator: exact retention and workload at 7, 14, 21 and 30 days, parity with the forgetting curve, SM-2 intervals and lapses, monotonicity, missed-streak recovery, night-before comparison, no change to real cards, non-finite card field guards, gap clamping for short horizons, page wiring and labels |
| tests/presets.test.js | 19 | Built-in passages |
| tests/shell.test.js | 40 | Service worker, page ids, mobile nav a11y and layout, mobile step nav labels visible, quiz tab wrap at 480px, 44px touch targets on mobile and desktop, studylens-v17 cache parity, never-studied forgetting-curve label, interactive graph, graph hit targets, document Escape listener, WCAG AA text/placeholder (4.5:1) and non-text (3:1) contrast in both themes, --warning contrast in both themes, one-page @media print palette that overrides dark mode, no personal name in docs or runtime prose, and the el() helper rendering falsy values |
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

Any modern browser with ES2020 support. Responsive CSS targets both mobile (390px) and desktop (1280px) viewports, verified statically alongside the automated Node test suite (`npm test`) and project check suite (`npm run check`). A print stylesheet renders dark ink on white paper in both themes, hides interactive controls, and condenses the study summary, top concepts and flashcards, the exam-day retention comparison and the disclaimer onto a single US Letter or A4 page. No build step.

## AI-Assisted Development Disclosure

StudyLens AI is a solo project built with AI coding assistants. AI coding tools wrote most of the code and tests. They also helped write the documentation and review the work. They had normal tool and network access while working. The finished app calls no AI service and makes no outside requests.

Correctness is checked by an automated suite: 631 tests (`npm test`) and 58 project checks (`npm run check`). TF-IDF, TextRank, cosine similarity, logistic regression and SM-2 are published methods.

## License

MIT. See [LICENSE](LICENSE).
