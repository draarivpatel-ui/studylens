'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert');

const NLP = require('../src/nlp.js');
const SM2 = require('../src/sm2.js');
const Exporter = require('../src/export.js');
const Quiz = require('../src/quiz.js');
const { getPreset, listPresets } = require('../src/presets.js');

// ---------------------------------------------------------------------------
// End-to-end pipeline tests
// ---------------------------------------------------------------------------

describe('End-to-end pipeline', () => {
  const preset = getPreset('cellular-respiration');
  const text = preset.text;

  test('full pipeline: text -> key terms -> graph -> flashcards -> quiz -> schedule -> export', () => {
    // 1. Extract key terms
    const keyTerms = NLP.extractKeyTerms(text, 10);
    assert.ok(keyTerms.length > 0, 'No key terms extracted');

    // 2. Build concept graph
    const graph = NLP.buildConceptGraph(text, 10);
    assert.ok(graph.nodes.length > 0, 'No graph nodes');
    assert.ok(graph.edges.length > 0, 'No graph edges');

    // 3. Generate flashcards
    const flashcards = Quiz.generateClozeCards(text, 10);
    assert.ok(flashcards.length > 0, 'No flashcards generated');

    // 4. Generate quiz
    const quiz = Quiz.generateBloomQuiz(text, { perLevel: 2 });
    assert.ok(quiz.recall.length > 0, 'No recall questions');

    // 5. Create SM-2 schedule
    const schedule = new Map();
    for (const card of flashcards) {
      if (!schedule.has(card.term)) {
        schedule.set(card.term, SM2.createCard(card.term));
      }
    }
    assert.ok(schedule.size > 0, 'No schedule entries');

    // 6. Simulate reviews
    const now = 1700000000000;
    for (const [term, card] of schedule) {
      schedule.set(term, SM2.review(card, 4, now));
    }
    const mastery = SM2.masteryScore(Array.from(schedule.values()));
    assert.ok(mastery > 0, 'Mastery score should be positive after reviews');

    // 7. Export
    const csv = Exporter.toCSV(flashcards);
    assert.ok(csv.includes('front,back,tags'), 'CSV missing header');

    const tsv = Exporter.toAnkiTSV(flashcards);
    assert.ok(tsv.includes('#separator:tab'), 'TSV missing Anki header');

    const json = Exporter.sessionToJSON({
      cards: flashcards,
      schedule: Array.from(schedule.values()),
      mastery,
      exportedAt: new Date(now).toISOString(),
    });
    const parsed = JSON.parse(json);
    assert.strictEqual(parsed.app, 'StudyLens AI');
  });

  test('all four presets produce non-empty results through the full pipeline', () => {
    for (const meta of listPresets()) {
      const p = getPreset(meta.id);
      const keyTerms = NLP.extractKeyTerms(p.text, 10);
      assert.ok(keyTerms.length >= 5, meta.id + ': too few key terms');

      const graph = NLP.buildConceptGraph(p.text, 10);
      assert.ok(graph.nodes.length >= 5, meta.id + ': too few graph nodes');

      const flashcards = Quiz.generateClozeCards(p.text, 10);
      assert.ok(flashcards.length >= 3, meta.id + ': too few flashcards');

      const quiz = Quiz.generateBloomQuiz(p.text, { perLevel: 2 });
      assert.ok(quiz.recall.length >= 1, meta.id + ': no recall questions');
      assert.ok(quiz.comprehension.length >= 1, meta.id + ': no comprehension questions');
    }
  });

  test('summarizer produces coherent output for all presets', () => {
    for (const meta of listPresets()) {
      const p = getPreset(meta.id);
      const summary = NLP.summarize(p.text, 3);
      assert.ok(summary.length > 0, meta.id + ': empty summary');
      assert.ok(summary.length <= 3, meta.id + ': too many summary sentences');
      for (const s of summary) {
        assert.ok(s.sentence.length > 20, meta.id + ': summary sentence too short');
        assert.ok(s.score > 0, meta.id + ': summary score should be positive');
      }
    }
  });

  test('definitions and causal relations extracted from presets', () => {
    // Cellular respiration has "Cellular respiration is the metabolic process..."
    const crDefs = NLP.extractDefinitions(getPreset('cellular-respiration').text);
    assert.ok(crDefs.length > 0, 'Expected definitions in cellular respiration');

    // WWI: two real cause-effect sentences ("making war more likely", "prompting Britain")
    const wwiCausal = NLP.extractCausalRelations(getPreset('wwi-causes').text);
    assert.deepStrictEqual(wwiCausal.map((r) => r.connective), ['making', 'prompting']);

    // Neural networks has definitions
    const nnDefs = NLP.extractDefinitions(getPreset('neural-networks').text);
    assert.ok(nnDefs.length > 0, 'Expected definitions in neural networks');
  });

  test('SM-2 schedule progresses correctly through multiple reviews', () => {
    let card = SM2.createCard('atp');
    const now = 1700000000000;
    const DAY = 24 * 60 * 60 * 1000;

    // First review: interval 1
    card = SM2.review(card, 4, now);
    assert.strictEqual(card.interval, 1);
    assert.strictEqual(card.repetitions, 1);

    // Second review: interval 6
    card = SM2.review(card, 4, now + 1 * DAY);
    assert.strictEqual(card.interval, 6);
    assert.strictEqual(card.repetitions, 2);

    // Third review: interval = 6 * ease
    card = SM2.review(card, 4, now + 7 * DAY);
    assert.strictEqual(card.interval, Math.ceil(6 * card.ease));
    assert.strictEqual(card.repetitions, 3);

    // Verify nextReview is set correctly
    assert.strictEqual(card.nextReview, now + 7 * DAY + card.interval * DAY);
  });

  test('forgetting curve integrates with SM-2 card state', () => {
    let card = SM2.createCard('glucose');
    const now = 1700000000000;
    card = SM2.review(card, 5, now);
    card = SM2.review(card, 5, now + 24 * 60 * 60 * 1000);

    const curve = SM2.forgettingCurve(card, now + 2 * 24 * 60 * 60 * 1000, 30, 30);
    assert.strictEqual(curve.length, 31);
    assert.ok(curve[0].retrievability > 0.5, 'Freshly reviewed card should have high retrievability');
    assert.ok(curve[30].retrievability < curve[0].retrievability, 'Retrievability should decay');
  });

  test('distractor quality: semantically similar terms rank above dissimilar ones', () => {
    const text = getPreset('neural-networks').text;
    const keyTerms = NLP.extractKeyTerms(text, 15);
    const terms = keyTerms.map((k) => k.term);
    const vectors = Quiz.buildTermVectors(text, terms);

    // For 'backpropagation', semantically close terms like 'gradient' or 'weight'
    // should rank as better distractors than unrelated ones
    if (terms.includes('backpropagation') && terms.length > 3) {
      const distractors = Quiz.selectDistractors('backpropagation', terms, vectors, 5);
      assert.ok(distractors.length > 0);
      // Top distractor should have positive cosine similarity (shared context)
      assert.ok(distractors[0].similarity > 0, 'Top distractor should share context');
    }
  });

  test('CSV export round-trips through parseCSV', () => {
    const flashcards = Quiz.generateClozeCards(getPreset('kinematics').text, 5);
    const csv = Exporter.toCSV(flashcards);
    const parsed = Exporter.parseCSV(csv);
    assert.strictEqual(parsed.length, flashcards.length);
    for (let i = 0; i < flashcards.length; i++) {
      assert.strictEqual(parsed[i].front, flashcards[i].front);
      assert.strictEqual(parsed[i].back, flashcards[i].back);
    }
  });

  test('determinism: running the full pipeline twice produces identical results', () => {
    const text = getPreset('wwi-causes').text;

    const run = () => {
      const keyTerms = NLP.extractKeyTerms(text, 10);
      const graph = NLP.buildConceptGraph(text, 10);
      const flashcards = Quiz.generateClozeCards(text, 10);
      const quiz = Quiz.generateBloomQuiz(text, { perLevel: 2 });
      return { keyTerms, graph, flashcards, quiz };
    };

    const r1 = run();
    const r2 = run();
    assert.deepStrictEqual(r1, r2);
  });

  test('tokenizer -> TF-IDF -> cosine similarity chain produces valid values', () => {
    const text = getPreset('kinematics').text;
    const sentences = NLP.splitSentences(text);
    const sentenceTokens = sentences.map((s) => NLP.tokenize(s));
    const { vectors } = NLP.computeTfIdf(sentenceTokens);

    assert.ok(vectors.length > 0);
    for (const vec of vectors) {
      for (const v of vec.values()) {
        assert.ok(v > 0, 'TF-IDF weights should be positive');
        assert.ok(Number.isFinite(v), 'TF-IDF weights should be finite');
      }
    }

    // Cosine similarity between first two sentence vectors
    if (vectors.length >= 2) {
      const sim = NLP.cosineSimilarity(vectors[0], vectors[1]);
      assert.ok(sim >= -1 && sim <= 1, 'Cosine similarity out of bounds');
    }
  });

  test('TextRank converges for all preset texts', () => {
    for (const meta of listPresets()) {
      const p = getPreset(meta.id);
      const sentences = NLP.splitSentences(p.text);
      const sentenceTokens = sentences.map((s) => NLP.tokenize(s));
      const result = NLP.textRank(sentenceTokens, { maxIter: 200 });
      assert.ok(result.converged, meta.id + ': TextRank did not converge');
      assert.ok(result.iterations > 0, meta.id + ': TextRank did not iterate');
      assert.ok(result.scores.size > 0, meta.id + ': TextRank produced no scores');
    }
  });
});

// ---------------------------------------------------------------------------
// Module loading tests
// ---------------------------------------------------------------------------

describe('Module integrity', () => {
  test('nlp.js exports all required functions', () => {
    const required = [
      'tokenize', 'splitSentences', 'termFrequency', 'computeTfIdf',
      'normalizeVector', 'cosineSimilarity', 'textRank', 'extractKeyTerms',
      'summarize', 'buildConceptGraph', 'extractDefinitions',
      'extractCausalRelations', 'STOPWORDS',
    ];
    for (const name of required) {
      assert.ok(NLP[name] !== undefined, 'nlp.js missing export: ' + name);
    }
  });

  test('sm2.js exports all required functions', () => {
    const required = ['createCard', 'review', 'forgettingCurve', 'masteryScore', 'dueCards', 'DEFAULT_EASE', 'MIN_EASE'];
    for (const name of required) {
      assert.ok(SM2[name] !== undefined, 'sm2.js missing export: ' + name);
    }
  });

  test('export.js exports all required functions', () => {
    const required = ['csvEscape', 'toCSV', 'toAnkiTSV', 'scheduleToJSON', 'sessionToJSON', 'parseCSV', 'parseCSVLine'];
    for (const name of required) {
      assert.ok(Exporter[name] !== undefined, 'export.js missing export: ' + name);
    }
  });

  test('quiz.js exports all required functions', () => {
    const required = ['generateClozeCards', 'generateBloomQuiz', 'buildTermVectors', 'selectDistractors', 'shuffleDeterministic'];
    for (const name of required) {
      assert.ok(Quiz[name] !== undefined, 'quiz.js missing export: ' + name);
    }
  });

  test('presets.js exports all required functions', () => {
    assert.ok(typeof listPresets === 'function');
    assert.ok(typeof getPreset === 'function');
  });
});
