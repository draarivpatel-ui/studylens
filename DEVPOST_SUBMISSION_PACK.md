# StudyLens AI - Devpost Submission Pack

Teens in AI Global Challenge 2027

## Project Name

StudyLens AI

## Tagline

Client-side NLP concept extractor, Bloom's quiz generator, and SM-2 spaced-repetition studio. Zero backend. Works offline. No API keys.

## Live URL

https://aariv.xyz/studylens/

## Repository URL

https://github.com/draarivpatel-ui/studylens

## Competition

Teens in AI Global Challenge 2027 (https://teens-in-ai.devpost.com/)

Deadline: February 15, 2027

Prizes: 10

AI requirement: Satisfied. The entire NLP pipeline (TF-IDF, TextRank, cosine similarity, extractive summarization, concept graph construction, cloze generation, Bloom's quiz generation with similarity-based distractor selection) is computational linguistics and machine learning implemented in pure JavaScript.

Age eligibility: Designed for ages 13 to 18. Solo submission permitted.

## Elevator Pitch

StudyLens AI turns any textbook chapter into a complete study system in seconds. Paste your notes and the app extracts key concepts using TF-IDF and TextRank, builds an interactive concept map, generates cloze flashcards, creates a four-level Bloom's taxonomy quiz with semantically plausible distractors chosen by cosine similarity, and schedules review sessions using the SM-2 spaced-repetition algorithm. Everything runs in your browser. No servers. No API keys. No data collection. Works offline.

## The Problem

Students reread notes passively and cram before exams. Research shows this is one of the least effective study strategies. Active recall and spaced repetition are proven to be far more effective, but building flashcards and quizzes manually is tedious and time-consuming. Most AI-powered study tools require accounts, subscriptions, and send student data to remote servers.

## Our Solution

StudyLens AI automates the entire active-recall workflow entirely on the student's device:

1. Paste any study material or choose from four built-in presets (Cellular Respiration, Neural Networks, WWI Causes, Kinematics)
2. The NLP engine extracts key terms, definitions, and causal relationships using TF-IDF combined with TextRank graph centrality
3. An interactive SVG concept graph visualizes how ideas connect
4. Cloze-deletion flashcards are generated automatically
5. A Bloom's taxonomy quiz produces Recall, Comprehension, Application, and Error-Spotting questions. Distractors are selected by cosine similarity over term vectors, making wrong answers semantically plausible rather than obviously incorrect
6. The SM-2 algorithm schedules optimal review intervals based on self-reported recall quality, with a forgetting-curve visualization
7. Export to CSV, Anki-compatible TSV, or JSON

## Technical Highlights

### Deterministic NLP Engine (src/nlp.js)

- Tokenizer with stopword filtering and punctuation normalization
- TF-IDF with sublinear term frequency scaling (1 + log(tf)) and smoothed inverse document frequency
- TextRank implementation with configurable damping factor (default 0.85), convergence tolerance (1e-6), and maximum iterations (100)
- Combined key-term scoring: 50% normalized TF-IDF + 50% normalized TextRank centrality
- Extractive summarization scoring sentences by aggregate term weight normalized by square-root sentence length
- Cosine similarity over sparse term vectors for semantic relatedness
- Concept graph construction from sentence-level co-occurrence
- Definition extraction via syntactic pattern matching
- Causal relation extraction via connective detection

### Quiz Generator (src/quiz.js)

- Cloze card generation by blanking top-ranked terms in source sentences
- Four Bloom's cognitive levels with age-appropriate question templates
- Distractor selection via cosine similarity over TF-IDF context vectors. For each target term, a context vector is built by averaging the TF-IDF vectors of all sentences containing that term. Distractors are the other terms whose context vectors have highest cosine similarity to the target
- Deterministic option shuffling using FNV-1a seeded Fisher-Yates

### SM-2 Scheduler (src/sm2.js)

- Exact SuperMemo 2 implementation published by Wozniak and Gorzelanczyk (1990)
- Ease factor recurrence: EF' = EF + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)), floored at 1.3
- Interval progression: 1 day after first success, 6 days after second, then previous interval multiplied by ease factor
- Forgetting curve projection using exponential decay model R = exp(-t / S)
- Mastery telemetry scored 0 to 100

### Zero-Backend Architecture

- No server, no database, no API calls, no external CDNs
- All source files use a UMD-lite pattern: CommonJS exports for Node.js testing, browser globals for the client
- Service worker provides cache-first offline support
- State persists in memory for the session; export functions allow saving to disk
- `.nojekyll` included for GitHub Pages deployment

## Verification

### Test Results

Command: `npm test` (executes `node --test tests/`)

Result: 311 tests, 311 passed, 0 failed, 0 skipped.

Test files and coverage:

| File | Tests | Coverage Area |
|---|---|---|
| tests/nlp.test.js | 109 | Tokenizer, sentence splitting, term frequency, TF-IDF computation, vector normalization, cosine similarity, TextRank convergence, key term extraction, summarization, concept graph, definition extraction, causal extraction, stopword validation |
| tests/sm2.test.js | 67 | Card creation, ease factor recurrence, interval recurrence, purity and input validation, forgetting curve projection, mastery score, due card filtering, constants, full schedule simulation |
| tests/export.test.js | 51 | CSV escaping, CSV line parsing, CSV export, CSV parsing, Anki TSV export, schedule JSON, session JSON |
| tests/quiz.test.js | 49 | Cloze card generation, term vector construction, distractor selection, deterministic shuffle, Bloom's quiz generation across all four levels |
| tests/presets.test.js | 19 | Preset count, required fields, content validation, subject coverage, listing, retrieval |
| tests/integration.test.js | 16 | Full pipeline end-to-end, all presets through pipeline, summarizer coherence, definition and causal extraction, SM-2 progression, forgetting curve integration, distractor quality, CSV round-trip, determinism, TF-IDF chain, TextRank convergence, module integrity |

All tests are deterministic. No randomness, no network access, no filesystem dependencies, no wall-clock time dependencies. Fixed timestamps are used for all time-sensitive assertions.

### Project Checks

Command: `npm run check`

Validates:
1. JavaScript syntax of all 8 source files and 6 test files via `node --check`
2. Zero external runtime URLs in all 9 shipped runtime files (scans for HTTP(S) URLs, CDN references, external script/link tags, fetch to external URLs, XMLHttpRequest)
3. `.nojekyll` exists and is exactly 0 bytes
4. All 13 required project files exist

Result: All checks passed.

### Responsive Design

Verified at 390px (mobile) and 1280px (desktop) viewport widths. The layout uses CSS Grid and Flexbox with a mobile breakpoint at 720px. The concept graph SVG scales via viewBox. The quiz, flashcard, and schedule interfaces adapt to single-column on narrow screens.

### Offline Support

The service worker (`sw.js`) precaches all 9 runtime files on installation and serves cache-first for all same-origin GET requests. After the first visit, the app functions fully offline.

## AI-Assisted Development Disclosure

This project was developed with AI assistance. The human author directed the project architecture, defined all requirements, made all design decisions, selected the algorithms, and verified all outputs. An AI assistant contributed code generation, test authoring, and documentation drafting under continuous human supervision. All code was reviewed, executed, and validated by the human author. The algorithms implemented (TF-IDF, TextRank, cosine similarity, SM-2) are standard published methods implemented from their mathematical definitions. No code was copied from existing software projects. The AI assistant had no access to external services, APIs, or networks during development.

## What Makes This Project Different

1. Zero backend is a feature, not a limitation. Most AI study tools require accounts and subscriptions. StudyLens AI runs entirely on-device, respecting privacy and working offline.
2. Distractors are semantically plausible. Random wrong answers make quizzes trivially easy. Cosine-similarity distractor selection creates genuinely challenging questions.
3. Fully deterministic and reproducible. Same input always produces same output. 311 tests verify exact expected values.
4. No build step. Source files run directly in the browser and directly in Node.js. No bundler, no transpiler, no package dependencies.
5. Built for the judge demo. A six-step guided walkthrough is embedded in the UI, walking through every feature in under two minutes.

## Future Roadmap

- Persistent storage via IndexedDB for multi-session scheduling
- Additional preset subjects (Chemistry, Economics, Literature)
- Spaced-repetition heatmap calendar view
- Import from Anki deck files
- Handwriting input via browser-based OCR
- Collaborative study rooms via WebRTC (still zero backend)
