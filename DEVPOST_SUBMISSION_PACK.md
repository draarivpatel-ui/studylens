# StudyLens AI - Devpost Submission Pack

Teens in AI Global Challenge 2027

## Project Name

StudyLens AI

## Tagline

Turn your notes into concepts, flashcards, quizzes and a review schedule. The AI trains in your browser and your notes never leave it.

## Live URL

https://aariv.xyz/studylens/

## Demo Video

https://youtu.be/7v59cZg_P9s

## Repository URL

https://github.com/draarivpatel-ui/studylens

## Competition

Teens in AI Global Challenge 2027 (https://teens-in-ai.devpost.com/)

Deadline: February 15, 2027

Prizes: 10

AI used: classical natural language processing (TF-IDF, TextRank, sentence rules) plus two small logistic regression models trained on the device. One learns believable wrong answers from the student's text. The other learns from the student's review history. It is not deep learning and uses no outside AI service.

Age eligibility: Designed for ages 13 to 18. Solo submission permitted.

## Elevator Pitch

StudyLens AI turns a textbook chapter into a study system. Paste your notes and it finds the key concepts, maps how they connect, makes flashcards, writes a four-level quiz, and schedules reviews with SM-2. A small model trains on your text in the browser to pick wrong answers that are believable. Progress is saved on your device. No servers, no API keys, and it works offline.

## The Problem

Students reread notes passively and cram before exams. Practice testing and spaced review work better, but making flashcards and quizzes by hand takes a long time. Many AI study tools need an account and send student notes to a server.

## Our Solution

1. Paste study material or choose one of four built-in topics (Cellular Respiration, Neural Networks, World War I Causes, Kinematics)
2. TF-IDF and TextRank rank the concepts. Plurals and fixed phrases are merged. Rules pull out definitions and causes
3. A concept map shows which ideas appear together
4. Cloze flashcards cover the whole text, from the first sentence to the last
5. A quiz asks Recall, Comprehension, Application and Error Spotting questions, with wrong options picked by a model trained on that text
6. SM-2 schedules each card, and the forgetting curve follows the card being reviewed
7. Progress is saved in the browser. Export to CSV, Anki TSV or JSON, and import JSON on another device

## Technical Highlights

### On-Device Machine Learning (src/ml-classifier.js)

- Logistic regression written from scratch: full-batch gradient descent, L2 penalty, standardized inputs, zero starting weights
- Distractor model: self-supervised. It hides a concept in a sentence and learns to tell it from concepts that do not belong there, using five inputs built from TF-IDF, co-occurrence and position
- Tested by 4-fold cross-validation on held-out sentences, with cosine similarity as the comparison:

| Topic | Training examples | Held-out AUC, model | Held-out AUC, cosine similarity alone |
|---|---|---|---|
| Cellular Respiration | 1,991 | 0.69 | 0.63 |
| Neural Networks | 1,972 | 0.71 | 0.58 |
| World War I Causes | 2,014 | 0.69 | 0.70 |
| Kinematics | 1,616 | 0.80 | 0.65 |

An AUC of 0.50 is guessing and 1.00 is perfect. These are modest scores from about 60 to 75 hidden concepts per topic. The model beats plain cosine similarity on three topics and is about level on the fourth. The app shows the same numbers, worked out live, for any text you paste.

- Recall model: learns from the student's own grades and puts the due cards most likely to be missed first. It stays off until there are 20 reviews with both outcomes, and stays off if it does worse than guessing on held-out reviews

### Classical NLP Engine (src/nlp.js)

- TF-IDF with sublinear scaling and smoothed IDF, and TextRank with damping 0.85, tolerance 1e-6 and at most 100 iterations
- Plural stemming and phrase merging, so "molecule" and "molecules" are one concept
- Definition and fact rules that reject pronoun-led phrases
- Cause and effect rules with the direction checked by tests on every built-in topic

### Quiz Generator (src/quiz.js)

- Every question must pass a check before it is shown: 4 different options, one right answer, and no form of the answer in the prompt
- Questions that fail are dropped, never shown broken
- Option order comes from a seeded shuffle

### SM-2 Scheduler (src/sm2.js)

- Published SM-2 intervals: 1 day, 6 days, then previous interval times ease factor, rounded up
- Passed review: EF' = EF + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)), never below 1.3
- Failed review (grade below 3): repetitions restart at 0, the interval is 1 day, and the ease factor is unchanged
- One part of SM-2 is not included: repeating cards graded below 4 again on the same day

### Saved Progress and Offline Use

- localStorage keeps each deck's schedule, history and answers. Imported files are checked before use
- The service worker makes the app work offline after the first visit and never touches other apps' caches
- No server, no outside requests, no build step

## Verification

### Test Results

Command: `npm test`

Result: 465 tests, 465 passed, 0 failed, 0 skipped.

| File | Tests | Coverage Area |
|---|---|---|
| tests/nlp.test.js | 109 | Tokenizer, TF-IDF, TextRank, key terms, summary, map, extraction |
| tests/quality.test.js | 111 | Question quality, card spread, cause and effect direction, concept merging |
| tests/sm2.test.js | 67 | SM-2 rule, forgetting curve, mastery |
| tests/export.test.js | 53 | CSV, Anki TSV, JSON |
| tests/quiz.test.js | 49 | Cards, distractors, shuffle, quiz fields |
| tests/ml.test.js | 19 | Both models, AUC, held-out scores |
| tests/presets.test.js | 19 | Built-in passages |
| tests/integration.test.js | 16 | Full pipeline |
| tests/storage.test.js | 11 | Save, reload, import, merge |
| tests/shell.test.js | 11 | Service worker, demo order, colour contrast |

### Project Checks

Command: `npm run check`

Result: 53 checks passed, 0 failed. They cover JavaScript syntax, zero external runtime URLs in 11 shipped files, a 0-byte `.nojekyll`, 16 required files, and the release rules listed in the README.

### Browser Check

A headless Chromium run covered all six demo steps, reviewing, reload, reset, export and import, keyboard card flips, dark mode, 390px and 1280px widths, and an offline reload. It found no console errors and no outside requests. That run is separate from `npm test`.

### Accessibility

Text colours meet WCAG AA contrast (4.5 to 1) in both themes, checked by a test. Flashcards and quiz tabs work from the keyboard.

## AI-Assisted Development Disclosure

StudyLens AI is a solo developer entry built with AI coding assistants. The developer set the goal and direction. The assistants wrote much of the code, tests and documentation, and also reviewed it. They had normal tool and network access while working. The finished app calls no AI service and makes no outside requests.

Correctness is checked by an automated suite: 465 tests (`npm test`) and 53 project checks (`npm run check`). TF-IDF, TextRank, cosine similarity, logistic regression and SM-2 are published methods.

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
