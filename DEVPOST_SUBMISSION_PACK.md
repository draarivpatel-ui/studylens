# StudyLens AI - Devpost Submission Pack

## Project Name

StudyLens AI

## Tagline

Cramming can get you through the test. What do you still know a week later? Paste your notes and see.

Cramming the night before can get you through a test. How much do you still know a week later?

Try it. Open https://aariv.xyz/studylens/, press Cellular Respiration, then Analyze with NLP Engine. The sample lesson becomes 20 flashcards. Then go to Review, open the Exam-Day Retention Simulator and choose 14 Days. In the model, cramming leaves you with about 77 of 100 cards on test day and 12 a week later. Spreading the reviews out gives about 91, and then 81. It also takes more work, 78 card reviews over 9 days. Fourteen days is one of the better cases. With only 7 days or with 30, about 64 cards are left a week later.

These numbers come from a memory formula. They were not measured on real students.

## Live URL

https://aariv.xyz/studylens/

## Demo Video

https://youtu.be/gXz3xRhdafk

## Repository URL

https://github.com/draarivpatel-ui/studylens

## On-Device AI Summary

AI used: classical natural language processing (TF-IDF, TextRank, sentence rules) plus two small logistic regression models trained on the device. One learns believable wrong answers from the student's text. The other learns from the student's review history. It is not deep learning and uses no outside AI service.

## Elevator Pitch

StudyLens AI turns a textbook chapter into a study system. Paste your notes and it finds the key concepts, maps how they connect, makes flashcards, writes a four-level quiz, and schedules reviews with SM-2. A small model trains on your text in the browser to pick wrong answers that are believable. Progress is saved on your device. No servers, no API keys, and it works offline.

## The Problem

StudyLens AI addresses UN Sustainable Development Goal 4 (Quality Education) under the AI for Education & Access to Learning track: it gives every student a free, offline, no-account AI study system, because practice testing and spaced review should not require a paid subscription or a server.

Students reread notes passively and cram before exams. Practice testing and spaced review work better, but making flashcards and quizzes by hand takes a long time. Many AI study tools need an account and send student notes to a server.

## Our Solution

1. Paste study material or choose one of four built-in topics (Cellular Respiration, Neural Networks, World War I Causes, Kinematics)
2. TF-IDF and TextRank rank the concepts. Plurals and fixed phrases are merged. Rules pull out definitions and causes
3. A concept map shows which ideas appear together
4. Cloze flashcards cover the whole text, from the first sentence to the last
5. A quiz asks Recall, Comprehension, Application and Error Spotting questions, with wrong options picked by a model trained on that text
6. SM-2 schedules each card, and the forgetting curve follows the card being reviewed
7. An exam-day simulator plays that schedule forward 7, 14, 21 or 30 days and compares it with cramming
8. Progress is saved in the browser. Export to CSV, Anki TSV or JSON, and import JSON on another device

## Technical Highlights

### On-Device Machine Learning (src/ml-classifier.js)

- Logistic regression written from scratch: full-batch gradient descent, L2 penalty, standardized inputs, zero starting weights
- Distractor model: self-supervised unbalanced logistic regression yielding calibrated match probabilities. It hides a concept in a sentence and learns to tell it from concepts that do not belong there, using five inputs built from TF-IDF, co-occurrence, position, frequency, and singular/plural fit
- Tested by strictly fold-local 4-fold cross-validation: raw sentences are split into folds first, then concepts, candidate distractors, TF-IDF vocab/stats, and negative groups are built strictly inside each training fold with zero held-out leakage. Out-of-fold probabilities are scored with ROC AUC, Brier score, and 10-bin ECE, with cosine similarity as comparison:

| Topic | Deployed examples | Held-out examples | Fold-local CV AUC | Cosine AUC | OOF Brier | OOF ECE (10-bin) |
|---|---|---|---|---|---|---|
| Cellular Respiration | 1,991 | 1,756 | 0.70 | 0.65 | 0.0366 | 0.0232 |
| Neural Networks | 1,972 | 1,506 | 0.71 | 0.60 | 0.0346 | 0.0159 |
| World War I Causes | 2,014 | 1,576 | 0.74 | 0.75 | 0.0353 | 0.0251 |
| Kinematics | 1,616 | 1,430 | 0.80 | 0.70 | 0.0305 | 0.0270 |

An AUC of 0.50 is guessing and 1.00 is perfect; Brier score and ECE are 0 when perfectly calibrated. These are modest scores from about 50 to 65 held-out hidden concepts per topic. The model beats plain cosine similarity on three topics and sits a tiny bit behind on World War I Causes (0.74 against 0.75). The app shows the same fold-local CV numbers, worked out live, for any text you paste.

- Recall model: learns from the student's own grades and puts the due cards most likely to be missed first. Evaluated via out-of-sample temporal validation (oldest 75% -> newest 25%) with accuracy, majority baseline, Brier score, and 5-bin ECE. It stays off until there are 20 reviews with both outcomes, stays off if the 75% validation fit loses to the majority baseline, and labels the full-history deployed refit separately from the 75% temporal holdout metrics

### Classical NLP Engine (src/nlp.js)

- TF-IDF with sublinear scaling and smoothed IDF, and TextRank with damping 0.85, tolerance 1e-6 and at most 100 iterations
- Plural stemming and phrase merging, so "molecule" and "molecules" are one concept
- Definition and fact rules that reject pronoun-led phrases
- Cause and effect rules with the direction checked by tests on every built-in topic

### Quiz Generator (src/quiz.js)

- Every question must pass a check before it is shown: 4 different options, one right answer, at most one blank, exact surface-form agreement for cloze blanks, and no form of the answer in the prompt
- Questions that fail are dropped, never shown broken
- Option order comes from a seeded shuffle

### SM-2 Scheduler (src/sm2.js)

- Published SM-2 (1987) intervals: 1 day, 6 days, then previous interval times ease factor, rounded up, capped at 3650 days (10 years)
- Ease factor updates on all grades 0 to 5: EF' = max(1.3, EF + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)))
- Failed review (grade below 3): after updating ease factor, repetitions restart at 0 and the interval becomes 1 day
- One part of SM-2 is not included: repeating cards graded below 4 again on the same day
- Forgetting curve clamps non-negative elapsed time so retrievability stays in [0, 1]; a card that has never been studied shows 0% retrievability with a "Not yet studied" label, matching the exam simulator, instead of a misleading decay from 100%. Mastery score is clamped to [0, 100], and the 3650-day interval cap is a StudyLens addition

### Exam-Day Retention Simulator (src/exam-sim.js)

- Found at the end of the Review step. It runs the app's real SM-2 scheduler over a copy of the deck, up to an exam 7, 14, 21 or 30 days away
- An interactive chart compares the SM-2 plan with a single pass on day 0, with the exact number of cards due each day
- One click simulates a missed 3-day streak and shows the drop, the lapses SM-2 restarts, and the cost in extra reviews
- Results for a new 20-card deck, with a peak load of 20 cards a day:

| Exam countdown | Single pass, exam day (%) | SM-2, exam day (%) | SM-2 card reviews | With missed streak, exam day (%) | Reviews with streak | SM-2 a week after the exam (%) |
|---|---|---|---|---|---|---|
| 7 days | 15.5 | 82.9 | 50 | 82.9 | 66 | 65.0 |
| 14 days | 2.4 | 91.2 | 78 | 84.4 | 104 | 81.4 |
| 21 days | 0.4 | 87.3 | 82 | 82.4 | 134 | 80.3 |
| 30 days | under 0.1 | 83.0 | 116 | 79.1 | 201 | 63.7 |

This is a deterministic exponential-decay planning model, not a measured student memory trial. Every plan uses R(t) = exp(-t / S) with the stability S from the app's forgetting curve (3.75 days for a new card studied once), and S was not fitted to student data. The spaced plan takes more reviews than the single pass (20). The app also shows the night-before case: 76.6% on exam day, then 11.8% a week later.

### Saved Progress and Offline Use

- localStorage keeps each deck's schedule, history and answers. Imported files are checked before use
- The service worker makes the app work offline after the first visit and never touches other apps' caches
- No server, no outside requests, no build step

## Verification

### Test Results

Command: `npm test`

Result: 631 tests, 631 passed, 0 failed, 0 skipped. Reproduce the four countdown rows with `node scripts/countdown-sweep.js`.

| File | Tests | Coverage Area |
|---|---|---|
| tests/quality.test.js | 126 | Zero multi-blank cloze questions, exact surface match, question quality, card spread, cause and effect direction, concept merging |
| tests/nlp.test.js | 109 | Tokenizer, TF-IDF, TextRank, key terms, summary, map, extraction |
| tests/sm2.test.js | 119 | Published SM-2 (1987) EF rule on grades 0 to 5, strict quality validation rejecting NaN, Infinity and non-numbers, 3650-day interval cap, forgetting curve clamping with never-studied cards honestly at 0 retrievability (matching the exam simulator) and studied cards unchanged, mastery clamping, non-finite lastReview and negative or non-finite interval guards |
| tests/export.test.js | 76 | CSV with negative number preservation and formula neutralization including full-width triggers, lossless tag escaping round-trip for semicolons, backslashes, quotes and commas, Anki TSV, JSON |
| tests/quiz.test.js | 49 | Cards, distractors, shuffle, quiz fields |
| tests/ml.test.js | 22 | Fold-local distractor CV, recall temporal validation parity, AUC, Brier score, ECE |
| tests/exam-sim.test.js | 42 | Exam simulator: exact retention and workload at 7, 14, 21 and 30 days, parity with the forgetting curve, SM-2 intervals and lapses, monotonicity, missed-streak recovery, night-before comparison, no change to real cards, non-finite card field guards, gap clamping for short horizons, page wiring and labels |
| tests/presets.test.js | 19 | Built-in passages |
| tests/shell.test.js | 40 | Service worker, studylens-v17 cache parity, never-studied forgetting-curve label, mobile nav a11y/layout, mobile step labels visible, quiz tab wrap at 480px, 44px touch targets on mobile and desktop, interactive graph, graph hit targets, document Escape handling, text and non-text contrast, --warning contrast in both themes, one-page @media print palette overriding dark mode, no personal name in docs or runtime prose, el() helper falsy rendering |
| tests/integration.test.js | 16 | Full pipeline |
| tests/storage.test.js | 12 | Save, reload, import, merge, future-timestamp rejection |

### Project Checks

Command: `npm run check`

Result: 58 checks passed, 0 failed. They cover JavaScript syntax, zero external runtime URLs in 12 shipped files, a 0-byte `.nojekyll`, 17 required files, and the release rules listed in the README.

### Accessibility

Text and placeholder colours meet WCAG AA contrast (4.5 to 1) and interactive input borders and concept graph edges meet WCAG non-text contrast (3 to 1) in both themes, checked by automated tests. The warning colour used for the forgetting-curve reference line also meets 4.5 to 1 in both themes. Every interactive control, including the step buttons, theme toggle, demo button and preset chips, is at least 44px tall on desktop as well as mobile. Workflow step buttons carry explicit aria-labels on mobile, and flashcards, quiz tabs, concept map nodes, and the guided demo work from the keyboard. A print stylesheet forces dark ink on a white background in both light and dark themes, hides interactive navigation, buttons and inputs, and condenses the study summary, top concepts and flashcards, the exam-day retention comparison and the disclaimer onto a single US Letter or A4 page.

## AI-Assisted Development Disclosure

StudyLens AI is a solo project built with AI coding assistants. AI coding tools wrote most of the code and tests. They also helped write the documentation and review the work. They had normal tool and network access while working. The finished app calls no AI service and makes no outside requests.

Correctness is checked by an automated suite: 631 tests (`npm test`) and 58 project checks (`npm run check`). TF-IDF, TextRank, cosine similarity, logistic regression and SM-2 are published methods.

## What Makes This Project Different

1. The AI runs on the student's device. Notes stay private, and it works offline.
2. The model is trained on the exact text being studied, and its real test score is shown next to the quiz.
3. Broken questions are never shown. Each one is checked for leaked answers and repeated options first.
4. Results are repeatable. The same text always gives the same quiz.
5. The guided demo runs the real app, one tab at a time.

## Future Roadmap

- Measure with students whether model-picked wrong answers are harder than random ones
- More built-in subjects (Chemistry, Economics, Literature)
- Calendar view of upcoming reviews
- Import from Anki deck files
