'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert');
const {
  generateClozeCards,
  generateBloomQuiz,
  buildTermVectors,
  selectDistractors,
  shuffleDeterministic,
} = require('../src/quiz.js');
const { getPreset } = require('../src/presets.js');

const SAMPLE_TEXT = `Photosynthesis is the process by which plants convert sunlight into energy. Chlorophyll absorbs light in the chloroplast. The Calvin cycle fixes carbon dioxide into glucose. Photosynthesis produces oxygen as a byproduct. Chlorophyll is the green pigment in plants. Light energy drives the synthesis of ATP.`;

// ---------------------------------------------------------------------------
// generateClozeCards tests
// ---------------------------------------------------------------------------

describe('generateClozeCards', () => {
  test('returns an array of cards', () => {
    const cards = generateClozeCards(SAMPLE_TEXT, 10);
    assert.ok(Array.isArray(cards));
    assert.ok(cards.length > 0);
  });

  test('respects maxCards limit', () => {
    const cards = generateClozeCards(SAMPLE_TEXT, 3);
    assert.ok(cards.length <= 3);
  });

  test('each card has front, back, tags, term, sentence', () => {
    const cards = generateClozeCards(SAMPLE_TEXT, 5);
    for (const card of cards) {
      assert.ok(card.hasOwnProperty('front'));
      assert.ok(card.hasOwnProperty('back'));
      assert.ok(card.hasOwnProperty('tags'));
      assert.ok(card.hasOwnProperty('term'));
      assert.ok(card.hasOwnProperty('sentence'));
    }
  });

  test('front contains the cloze blank marker', () => {
    const cards = generateClozeCards(SAMPLE_TEXT, 5);
    for (const card of cards) {
      assert.ok(card.front.includes('_____'));
    }
  });

  test('back equals the blanked term', () => {
    const cards = generateClozeCards(SAMPLE_TEXT, 5);
    for (const card of cards) {
      assert.strictEqual(card.back.toLowerCase(), card.term);
    }
  });

  test('front does not contain the answer term as a whole word', () => {
    const cards = generateClozeCards(SAMPLE_TEXT, 5);
    for (const card of cards) {
      const re = new RegExp('\\b' + card.term + '\\b', 'i');
      assert.ok(!re.test(card.front.replace(/_____/g, '')));
    }
  });

  test('tags include cloze and the term', () => {
    const cards = generateClozeCards(SAMPLE_TEXT, 5);
    for (const card of cards) {
      assert.ok(card.tags.includes('cloze'));
      assert.ok(card.tags.includes(card.term));
    }
  });

  test('returns empty array for empty text', () => {
    assert.deepStrictEqual(generateClozeCards(''), []);
  });

  test('returns empty array for text with only stopwords', () => {
    assert.deepStrictEqual(generateClozeCards('the and but is of'), []);
  });

  test('no duplicate cards', () => {
    const cards = generateClozeCards(SAMPLE_TEXT, 20);
    const keys = cards.map((c) => c.term + '::' + c.sentence);
    assert.strictEqual(new Set(keys).size, keys.length);
  });

  test('is deterministic', () => {
    const c1 = generateClozeCards(SAMPLE_TEXT, 10);
    const c2 = generateClozeCards(SAMPLE_TEXT, 10);
    assert.deepStrictEqual(c1, c2);
  });

  test('works with preset text', () => {
    const preset = getPreset('cellular-respiration');
    const cards = generateClozeCards(preset.text, 10);
    assert.ok(cards.length > 0);
  });
});

// ---------------------------------------------------------------------------
// buildTermVectors tests
// ---------------------------------------------------------------------------

describe('buildTermVectors', () => {
  const terms = ['photosynthesis', 'chlorophyll', 'calvin'];

  test('returns a Map', () => {
    const vectors = buildTermVectors(SAMPLE_TEXT, terms);
    assert.ok(vectors instanceof Map);
  });

  test('has an entry for each term', () => {
    const vectors = buildTermVectors(SAMPLE_TEXT, terms);
    for (const term of terms) {
      assert.ok(vectors.has(term));
    }
  });

  test('vectors are normalized (unit length)', () => {
    const vectors = buildTermVectors(SAMPLE_TEXT, terms);
    for (const [term, vec] of vectors) {
      if (vec.size === 0) continue;
      let sumSq = 0;
      for (const v of vec.values()) sumSq += v * v;
      assert.ok(Math.abs(Math.sqrt(sumSq) - 1) < 1e-6, 'Vector for ' + term + ' is not normalized');
    }
  });

  test('handles terms not in text', () => {
    const vectors = buildTermVectors(SAMPLE_TEXT, ['nonexistent']);
    assert.ok(vectors.has('nonexistent'));
    assert.strictEqual(vectors.get('nonexistent').size, 0);
  });

  test('is deterministic', () => {
    const v1 = buildTermVectors(SAMPLE_TEXT, terms);
    const v2 = buildTermVectors(SAMPLE_TEXT, terms);
    for (const term of terms) {
      const a = v1.get(term);
      const b = v2.get(term);
      assert.strictEqual(a.size, b.size);
      for (const [k, val] of a) {
        assert.strictEqual(val, b.get(k));
      }
    }
  });
});

// ---------------------------------------------------------------------------
// selectDistractors tests
// ---------------------------------------------------------------------------

describe('selectDistractors', () => {
  const terms = ['photosynthesis', 'chlorophyll', 'calvin', 'glucose', 'oxygen', 'atp'];
  let termVectors;

  test('returns array of scored candidates', () => {
    termVectors = buildTermVectors(SAMPLE_TEXT, terms);
    const distractors = selectDistractors('photosynthesis', terms, termVectors, 3);
    assert.ok(Array.isArray(distractors));
    for (const d of distractors) {
      assert.ok(d.hasOwnProperty('term'));
      assert.ok(d.hasOwnProperty('similarity'));
    }
  });

  test('respects k limit', () => {
    termVectors = buildTermVectors(SAMPLE_TEXT, terms);
    const distractors = selectDistractors('photosynthesis', terms, termVectors, 2);
    assert.ok(distractors.length <= 2);
  });

  test('excludes the target term itself', () => {
    termVectors = buildTermVectors(SAMPLE_TEXT, terms);
    const distractors = selectDistractors('photosynthesis', terms, termVectors, 5);
    assert.ok(!distractors.some((d) => d.term === 'photosynthesis'));
  });

  test('results sorted by descending similarity', () => {
    termVectors = buildTermVectors(SAMPLE_TEXT, terms);
    const distractors = selectDistractors('photosynthesis', terms, termVectors, 5);
    for (let i = 1; i < distractors.length; i++) {
      assert.ok(distractors[i - 1].similarity >= distractors[i].similarity);
    }
  });

  test('semantically related terms rank as better distractors', () => {
    // photosynthesis and chlorophyll co-occur frequently, so chlorophyll
    // should be a top distractor for photosynthesis
    termVectors = buildTermVectors(SAMPLE_TEXT, terms);
    const distractors = selectDistractors('photosynthesis', terms, termVectors, 5);
    const topTerms = distractors.map((d) => d.term);
    assert.ok(
      topTerms.includes('chlorophyll') || topTerms.includes('calvin') || topTerms.includes('glucose'),
      'Expected semantically related term in top distractors, got: ' + topTerms.join(', ')
    );
  });

  test('returns empty array for unknown target', () => {
    termVectors = buildTermVectors(SAMPLE_TEXT, terms);
    const distractors = selectDistractors('unknown', terms, termVectors, 3);
    assert.deepStrictEqual(distractors, []);
  });

  test('similarity values are in [-1, 1]', () => {
    termVectors = buildTermVectors(SAMPLE_TEXT, terms);
    const distractors = selectDistractors('photosynthesis', terms, termVectors, 5);
    for (const d of distractors) {
      assert.ok(d.similarity >= -1 && d.similarity <= 1);
    }
  });

  test('is deterministic', () => {
    termVectors = buildTermVectors(SAMPLE_TEXT, terms);
    const d1 = selectDistractors('photosynthesis', terms, termVectors, 3);
    const d2 = selectDistractors('photosynthesis', terms, termVectors, 3);
    assert.deepStrictEqual(d1, d2);
  });

  test('handles single candidate term', () => {
    termVectors = buildTermVectors(SAMPLE_TEXT, ['photosynthesis']);
    const distractors = selectDistractors('photosynthesis', ['photosynthesis'], termVectors, 3);
    assert.deepStrictEqual(distractors, []);
  });
});

// ---------------------------------------------------------------------------
// shuffleDeterministic tests
// ---------------------------------------------------------------------------

describe('shuffleDeterministic', () => {
  test('returns array of same length', () => {
    const arr = ['a', 'b', 'c', 'd'];
    const shuffled = shuffleDeterministic(arr, 'seed');
    assert.strictEqual(shuffled.length, arr.length);
  });

  test('returns same elements (permutation)', () => {
    const arr = ['a', 'b', 'c', 'd', 'e'];
    const shuffled = shuffleDeterministic(arr, 'seed');
    assert.deepStrictEqual([...shuffled].sort(), [...arr].sort());
  });

  test('is deterministic for same seed', () => {
    const arr = ['a', 'b', 'c', 'd', 'e'];
    const s1 = shuffleDeterministic(arr, 'hello');
    const s2 = shuffleDeterministic(arr, 'hello');
    assert.deepStrictEqual(s1, s2);
  });

  test('different seeds produce different orders (usually)', () => {
    const arr = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const s1 = shuffleDeterministic(arr, 'seed1');
    const s2 = shuffleDeterministic(arr, 'seed2');
    // With 8 elements, very unlikely to match by chance
    assert.notDeepStrictEqual(s1, s2);
  });

  test('does not mutate the input array', () => {
    const arr = ['a', 'b', 'c'];
    const snapshot = [...arr];
    shuffleDeterministic(arr, 'seed');
    assert.deepStrictEqual(arr, snapshot);
  });

  test('handles single element', () => {
    const shuffled = shuffleDeterministic(['only'], 'seed');
    assert.deepStrictEqual(shuffled, ['only']);
  });

  test('handles empty array', () => {
    assert.deepStrictEqual(shuffleDeterministic([], 'seed'), []);
  });

  test('handles two elements', () => {
    const shuffled = shuffleDeterministic(['a', 'b'], 'seed');
    assert.strictEqual(shuffled.length, 2);
    assert.deepStrictEqual([...shuffled].sort(), ['a', 'b']);
  });
});

// ---------------------------------------------------------------------------
// generateBloomQuiz tests
// ---------------------------------------------------------------------------

describe('generateBloomQuiz', () => {
  test('returns all four Bloom levels', () => {
    const quiz = generateBloomQuiz(SAMPLE_TEXT, { perLevel: 2 });
    assert.ok(Array.isArray(quiz.recall));
    assert.ok(Array.isArray(quiz.comprehension));
    assert.ok(Array.isArray(quiz.application));
    assert.ok(Array.isArray(quiz.errorSpotting));
  });

  test('recall questions have required fields', () => {
    const quiz = generateBloomQuiz(SAMPLE_TEXT, { perLevel: 2 });
    for (const q of quiz.recall) {
      assert.strictEqual(q.level, 'recall');
      assert.strictEqual(q.bloomLevel, 1);
      assert.ok(q.question);
      assert.ok(q.answer);
      assert.ok(Array.isArray(q.options));
      assert.ok(Array.isArray(q.distractors));
      assert.ok(q.explanation);
    }
  });

  test('comprehension questions have required fields', () => {
    const quiz = generateBloomQuiz(SAMPLE_TEXT, { perLevel: 2 });
    for (const q of quiz.comprehension) {
      assert.strictEqual(q.level, 'comprehension');
      assert.strictEqual(q.bloomLevel, 2);
      assert.ok(q.question);
      assert.ok(q.answer);
      assert.ok(Array.isArray(q.options));
    }
  });

  test('application questions have required fields', () => {
    const quiz = generateBloomQuiz(SAMPLE_TEXT, { perLevel: 2 });
    for (const q of quiz.application) {
      assert.strictEqual(q.level, 'application');
      assert.strictEqual(q.bloomLevel, 3);
      assert.ok(q.question);
      assert.ok(q.answer);
      assert.ok(Array.isArray(q.options));
    }
  });

  test('error spotting questions have required fields', () => {
    const quiz = generateBloomQuiz(SAMPLE_TEXT, { perLevel: 2 });
    for (const q of quiz.errorSpotting) {
      assert.strictEqual(q.level, 'errorSpotting');
      assert.strictEqual(q.bloomLevel, 4);
      assert.ok(q.question);
      assert.ok(q.answer);
      assert.ok(Array.isArray(q.options));
      assert.ok(q.correctTerm);
      assert.ok(q.wrongTerm);
    }
  });

  test('respects perLevel setting for recall', () => {
    const quiz = generateBloomQuiz(SAMPLE_TEXT, { perLevel: 2 });
    assert.ok(quiz.recall.length <= 2);
  });

  test('answer is always present in options', () => {
    const quiz = generateBloomQuiz(SAMPLE_TEXT, { perLevel: 3 });
    for (const level of ['recall', 'comprehension', 'application', 'errorSpotting']) {
      for (const q of quiz[level]) {
        assert.ok(
          q.options.includes(q.answer),
          'Answer "' + q.answer + '" not found in options for ' + level + ' question: ' + q.question
        );
      }
    }
  });

  test('options contain answer plus distractors', () => {
    const quiz = generateBloomQuiz(SAMPLE_TEXT, { perLevel: 2 });
    for (const q of quiz.recall) {
      assert.strictEqual(q.options.length, 1 + q.distractors.length);
    }
  });

  test('distractors do not include the answer', () => {
    const quiz = generateBloomQuiz(SAMPLE_TEXT, { perLevel: 3 });
    for (const level of ['recall', 'application', 'errorSpotting']) {
      for (const q of quiz[level]) {
        assert.ok(!q.distractors.includes(q.answer));
      }
    }
  });

  test('error spotting wrongTerm differs from correctTerm', () => {
    const quiz = generateBloomQuiz(SAMPLE_TEXT, { perLevel: 3 });
    for (const q of quiz.errorSpotting) {
      assert.notStrictEqual(q.correctTerm, q.wrongTerm);
    }
  });

  test('is deterministic', () => {
    const q1 = generateBloomQuiz(SAMPLE_TEXT, { perLevel: 2 });
    const q2 = generateBloomQuiz(SAMPLE_TEXT, { perLevel: 2 });
    assert.deepStrictEqual(q1, q2);
  });

  test('works with all four presets', () => {
    for (const presetId of ['cellular-respiration', 'neural-networks', 'wwi-causes', 'kinematics']) {
      const preset = getPreset(presetId);
      const quiz = generateBloomQuiz(preset.text, { perLevel: 2 });
      assert.ok(quiz.recall.length > 0, 'No recall questions for ' + presetId);
      assert.ok(quiz.comprehension.length > 0, 'No comprehension questions for ' + presetId);
      assert.ok(quiz.application.length > 0, 'No application questions for ' + presetId);
    }
  });

  test('handles empty text gracefully', () => {
    const quiz = generateBloomQuiz('', { perLevel: 2 });
    assert.strictEqual(quiz.recall.length, 0);
    assert.strictEqual(quiz.comprehension.length, 0);
    assert.strictEqual(quiz.application.length, 0);
    assert.strictEqual(quiz.errorSpotting.length, 0);
  });

  test('default perLevel is 3', () => {
    const quiz = generateBloomQuiz(SAMPLE_TEXT);
    assert.ok(quiz.recall.length <= 3);
  });

  test('recall question options are shuffled (not always answer-first)', () => {
    const quiz = generateBloomQuiz(SAMPLE_TEXT, { perLevel: 3 });
    // At least one question should have the answer not at index 0
    const anyShuffled = quiz.recall.some((q) => q.options[0] !== q.answer);
    assert.ok(anyShuffled, 'All recall answers are at index 0 - shuffle may be broken');
  });
});
