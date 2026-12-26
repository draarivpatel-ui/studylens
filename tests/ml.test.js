'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert');
const ML = require('../src/ml-classifier.js');
const NLP = require('../src/nlp.js');
const SM2 = require('../src/sm2.js');
const Quiz = require('../src/quiz.js');
const { getPreset, listPresets } = require('../src/presets.js');

const T0 = 1700000000000;
const DAY_MS = 24 * 60 * 60 * 1000;
const train = (text) => ML.trainDistractorModel(text, NLP.extractKeyTerms(text, 30));

describe('trainLogistic', () => {
  const X = [[0, 5], [1, 5], [2, 5], [3, 5], [4, 5], [5, 5]];
  const y = [0, 0, 0, 1, 1, 1];

  test('learns a separable rule and lowers its loss', () => {
    const m = ML.trainLogistic(X, y);
    assert.ok(m.finalLoss < m.initialLoss / 2);
    assert.ok(m.predict([0, 5]) < 0.5 && m.predict([5, 5]) > 0.5);
    assert.ok(m.weights[0] > 0);
  });
  test('starts from zero weights, so the first loss is ln 2', () => {
    assert.ok(Math.abs(ML.trainLogistic(X, y).initialLoss - Math.LN2) < 1e-9);
  });
  test('a constant feature gets no weight', () => {
    assert.ok(Math.abs(ML.trainLogistic(X, y).weights[1]) < 1e-9);
  });
  test('needs both classes', () => {
    assert.strictEqual(ML.trainLogistic(X, [1, 1, 1, 1, 1, 1]), null);
    assert.strictEqual(ML.trainLogistic([], []), null);
  });
  test('is deterministic', () => {
    assert.deepStrictEqual(ML.trainLogistic(X, y).weights, ML.trainLogistic(X, y).weights);
  });
});

describe('auc', () => {
  test('perfect, reversed and tied rankings', () => {
    assert.strictEqual(ML.auc([1, 2, 3, 4], [0, 0, 1, 1]), 1);
    assert.strictEqual(ML.auc([4, 3, 2, 1], [0, 0, 1, 1]), 0);
    assert.strictEqual(ML.auc([1, 1, 1, 1], [0, 1, 0, 1]), 0.5);
  });
  test('is null without both classes', () => assert.strictEqual(ML.auc([1, 2], [1, 1]), null));
});

describe('Calibration metrics (Brier & ECE)', () => {
  test('brierScore computes exact mean squared error', () => {
    assert.strictEqual(ML.brierScore([0, 1], [0, 1]), 0);
    assert.strictEqual(ML.brierScore([1, 0], [0, 1]), 1);
    assert.strictEqual(ML.brierScore([0.5, 0.5], [0, 1]), 0.25);
    assert.strictEqual(ML.brierScore([], []), null);
    assert.strictEqual(ML.brierScore([0.5], [0, 1]), null);
  });
  test('expectedCalibrationError computes exact binned calibration error', () => {
    assert.strictEqual(ML.expectedCalibrationError([0, 1], [0, 1], 10), 0);
    assert.ok(Math.abs(ML.expectedCalibrationError([0.2, 0.2, 0.8, 0.8], [0, 0, 1, 1], 10) - 0.2) < 1e-12);
    assert.strictEqual(ML.expectedCalibrationError([], [], 10), null);
  });
});

describe('Distractor model', () => {
  for (const { id } of listPresets()) {
    const text = getPreset(id).text;
    test('trains on ' + id + ' with fold-local CV, AUC, Brier and ECE', () => {
      const m = train(text);
      assert.ok(m.trained);
      assert.strictEqual(m.metrics.foldLocalCv, true);
      assert.ok(m.metrics.finalLoss < m.metrics.initialLoss);
      assert.strictEqual(m.metrics.folds, 4);
      assert.ok(m.metrics.heldOutPositives >= 40);
      assert.ok(m.metrics.heldOutAuc > 0.6, 'AUC ' + m.metrics.heldOutAuc);
      assert.ok(m.metrics.heldOutBrier >= 0 && m.metrics.heldOutBrier < 0.25, 'Brier ' + m.metrics.heldOutBrier);
      assert.ok(m.metrics.heldOutEce >= 0 && m.metrics.heldOutEce < 0.25, 'ECE ' + m.metrics.heldOutEce);
      assert.strictEqual(m.metrics.eceBins, 10);
    });
  }
  test('fold-local CV has zero held-out leakage into fold concepts, vocab, or weights', () => {
    const text = getPreset('cellular-respiration').text;
    const sentences = NLP.splitSentences(text);
    const stems = sentences.map((s) => NLP.tokenize(s).map(NLP.stem));
    const baseFold = ML.evaluateDistractorFold(sentences, stems, 0, 4, 30);

    // Mutate ONLY held-out sentences (index % 4 === 0) with brand-new rare terms.
    const mutated = sentences.map((s, i) => (i % 4 === 0 ? s + ' Xylophone zephyr quorum.' : s));
    const mutatedStems = mutated.map((s) => NLP.tokenize(s).map(NLP.stem));
    const mutatedFold = ML.evaluateDistractorFold(mutated, mutatedStems, 0, 4, 30);

    assert.deepStrictEqual(mutatedFold.trainConceptKeys, baseFold.trainConceptKeys);
    assert.strictEqual(mutatedFold.vocabSize, baseFold.vocabSize);
    assert.deepStrictEqual(mutatedFold.weights, baseFold.weights);
  });
  test('is deterministic', () => {
    const text = getPreset('kinematics').text;
    assert.deepStrictEqual(train(text).weights, train(text).weights);
    assert.deepStrictEqual(train(text).metrics, train(text).metrics);
  });
  test('scores stay between 0 and 1 and depend on the candidate', () => {
    const m = train(getPreset('kinematics').text);
    const scores = ['displacement', 'speed', 'moon', 'gravity'].map((c) => m.plausibility(c, 'velocity', 1));
    for (const s of scores) assert.ok(s > 0 && s < 1);
    assert.ok(new Set(scores).size > 1);
  });
  test('says so when a text is too short to learn from', () => {
    const m = train('The cat sat on a mat.');
    assert.strictEqual(m.trained, false);
    assert.strictEqual(m.metrics.heldOutAuc, null);
    assert.strictEqual(m.metrics.heldOutBrier, null);
    assert.strictEqual(m.metrics.heldOutEce, null);
  });
  test('the quiz really uses the scores: a different model picks different options', () => {
    const text = getPreset('kinematics').text;
    const real = train(text);
    const flipped = { ...real, plausibility: (...a) => 1 - real.plausibility(...a) };
    const options = (model) => Quiz.generateBloomQuiz(text, { model }).recall.map((q) => [...q.distractors].sort().join());
    assert.notDeepStrictEqual(options(real), options(flipped));
  });
});

describe('Recall model', () => {
  // Long sentences are missed, short ones are recalled.
  const entry = (i) => {
    const long = i % 2 === 0;
    return { id: 'c' + i, at: T0 + i, quality: long ? 1 : 5, features: ML.recallFeatures(SM2.createCard('c' + i), long ? 'w '.repeat(40) : 'w w w', T0) };
  };
  const log = Array.from({ length: 24 }, (_, i) => entry(i));

  test('stays off without enough history or with only one outcome', () => {
    assert.strictEqual(ML.trainRecallModel([]).trained, false);
    assert.strictEqual(ML.trainRecallModel(log.slice(0, ML.MIN_REVIEWS - 1)).trained, false);
    assert.strictEqual(ML.trainRecallModel(log.map((r) => ({ ...r, quality: 5 }))).trained, false);
  });
  test('learns from the review log, reports temporal 75/25 validation + Brier/ECE separately from full-history refit', () => {
    const m = ML.trainRecallModel(log);
    assert.ok(m.trained);
    assert.strictEqual(m.metrics.protocol, 'temporal-75-25');
    assert.strictEqual(m.metrics.trainCount, 18);
    assert.strictEqual(m.metrics.heldOut, 6);
    assert.strictEqual(m.metrics.accuracy, 1);
    assert.ok(m.metrics.brier >= 0 && m.metrics.brier < 0.25);
    assert.ok(m.metrics.ece >= 0 && m.metrics.ece <= 1);
    assert.strictEqual(m.metrics.eceBins, 5);
    assert.strictEqual(m.deployedFit.refitOnFullHistory, true);
    assert.strictEqual(m.deployedFit.trainCount, 24);
    const card = SM2.createCard('new');
    assert.ok(m.predict(card, 'w w w', T0) > m.predict(card, 'w '.repeat(40), T0));
  });
  test('stays off when it loses to guessing on the newest reviews', () => {
    // The pattern flips in the newest quarter, so what was learned is wrong.
    const flipped = log.map((r, i) => (i < 18 ? r : { ...r, quality: i === 18 ? 1 : 5, features: log[0].features }));
    const m = ML.trainRecallModel(flipped);
    assert.ok(m.metrics.accuracy < m.metrics.majorityAccuracy);
    assert.ok(m.metrics.brier >= 0 && m.metrics.brier <= 1);
    assert.ok(m.metrics.ece >= 0 && m.metrics.ece <= 1);
    assert.strictEqual(m.trained, false);
    assert.strictEqual(m.reason, 'weak');
    assert.strictEqual(m.deployedFit, null);
    assert.strictEqual(m.predict, undefined);
  });
  test('features use days since the last review', () => {
    const card = { ...SM2.createCard('a'), lastReview: T0 };
    assert.ok(Math.abs(ML.recallFeatures(card, 'x', T0 + 3 * DAY_MS)[4] - Math.log(4)) < 1e-12);
    assert.strictEqual(ML.recallFeatures(SM2.createCard('a'), 'x', T0)[4], 0);
  });
});
