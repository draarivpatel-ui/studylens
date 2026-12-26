/**
 * StudyLens AI - On-Device Learned Models
 * Two small logistic regressions, trained in the browser by full-batch
 * gradient descent. No pretrained weights, no network, no randomness: weights
 * start at zero, so the same input always gives the same model.
 *
 * 1. Distractor model. Self-supervised on the student's own text: hide a
 *    concept in a sentence and learn to tell the hidden concept from concepts
 *    that are not in that sentence. Wrong concepts the model finds believable
 *    become quiz options.
 * 2. Recall model. Supervised by the student's own review history: predicts
 *    whether a card will be recalled. It stays off until there is enough
 *    history and it does at least as well as guessing on held-out reviews.
 *    It only orders cards that SM-2 already says are due.
 *
 * These are linear models over hand-built features. They are not deep learning.
 * Works in Node.js and browser.
 */

(function (global) {
  'use strict';

  const NLP = typeof module !== 'undefined' && module.exports
    ? require('./nlp.js')
    : global.StudyLens.nlp;

  const { computeTfIdf, tokenize, splitSentences, stem, conceptKey, findPhrase, extractKeyTerms } = NLP;

  const DAY_MS = 24 * 60 * 60 * 1000;

  // -------------------------------------------------------------------------
  // Logistic regression
  // -------------------------------------------------------------------------

  function sigmoid(z) {
    return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
  }

  /**
   * L2-regularized logistic regression on standardized features. Classes get
   * equal weight unless opts.balanced is false. Returns null unless both
   * classes are present.
   */
  function trainLogistic(X, y, opts) {
    opts = opts || {};
    const epochs = opts.epochs || 150;
    const lr = opts.lr || 0.5;
    const l2 = opts.l2 !== undefined ? opts.l2 : 0.01;
    const n = X.length;
    const nPos = y.filter((v) => v === 1).length;
    if (n === 0 || nPos === 0 || nPos === n) return null;

    const d = X[0].length;
    const mean = new Array(d).fill(0);
    const std = new Array(d).fill(0);
    for (const row of X) for (let j = 0; j < d; j++) mean[j] += row[j] / n;
    for (const row of X) for (let j = 0; j < d; j++) std[j] += (row[j] - mean[j]) ** 2 / n;
    for (let j = 0; j < d; j++) std[j] = Math.sqrt(std[j]) || 1;
    // One flat array: several times faster than rows of arrays.
    const Z = new Float64Array(n * d);
    for (let i = 0; i < n; i++) for (let j = 0; j < d; j++) Z[i * d + j] = (X[i][j] - mean[j]) / std[j];
    const classWeight = opts.balanced === false ? [1, 1] : [n / (2 * (n - nPos)), n / (2 * nPos)];

    const w = new Float64Array(d);
    const grad = new Float64Array(d);
    let b = 0;
    let initialLoss = null;
    let loss = 0;
    for (let e = 0; e <= epochs; e++) {
      grad.fill(0);
      let gradB = 0;
      // The loss is only reported, so work it out for the first and last pass.
      const wantLoss = e === 0 || e === epochs;
      loss = 0;
      for (let i = 0; i < n; i++) {
        let z = b;
        for (let j = 0; j < d; j++) z += w[j] * Z[i * d + j];
        const p = sigmoid(z);
        const cw = classWeight[y[i]] / n;
        if (wantLoss) loss -= cw * Math.log(Math.max(1e-12, y[i] === 1 ? p : 1 - p));
        for (let j = 0; j < d; j++) grad[j] += cw * (p - y[i]) * Z[i * d + j];
        gradB += cw * (p - y[i]);
      }
      if (initialLoss === null) initialLoss = loss;
      if (e === epochs) break;
      for (let j = 0; j < d; j++) w[j] -= lr * (grad[j] + l2 * w[j]);
      b -= lr * gradB;
    }

    return {
      weights: Array.from(w),
      bias: b,
      initialLoss,
      finalLoss: loss,
      predict(row) {
        let z = b;
        for (let j = 0; j < d; j++) z += w[j] * ((row[j] - mean[j]) / std[j]);
        return sigmoid(z);
      },
    };
  }

  /** Area under the ROC curve from ranks, with ties counted as half. */
  function auc(scores, labels) {
    const order = scores.map((s, i) => ({ s, y: labels[i] })).sort((a, b) => a.s - b.s);
    let pos = 0;
    let rankSum = 0;
    for (let i = 0; i < order.length;) {
      let j = i;
      while (j < order.length && order[j].s === order[i].s) j++;
      const rank = (i + 1 + j) / 2;
      for (let k = i; k < j; k++) if (order[k].y === 1) { pos++; rankSum += rank; }
      i = j;
    }
    const neg = order.length - pos;
    if (pos === 0 || neg === 0) return null;
    return (rankSum - (pos * (pos + 1)) / 2) / (pos * neg);
  }

  /** Mean squared probability error (0 = perfect, 1 = worst). */
  function brierScore(probs, labels) {
    if (!Array.isArray(probs) || !Array.isArray(labels) || probs.length === 0 || probs.length !== labels.length) return null;
    let sum = 0;
    for (let i = 0; i < probs.length; i++) {
      const p = Math.min(1, Math.max(0, probs[i]));
      const d = p - labels[i];
      sum += d * d;
    }
    return sum / probs.length;
  }

  /** Expected Calibration Error across equal-width probability bins in [0, 1]. */
  function expectedCalibrationError(probs, labels, bins) {
    const numBins = bins || 10;
    if (!Array.isArray(probs) || !Array.isArray(labels) || probs.length === 0 || probs.length !== labels.length) return null;
    const counts = new Array(numBins).fill(0);
    const confSum = new Array(numBins).fill(0);
    const accSum = new Array(numBins).fill(0);
    for (let i = 0; i < probs.length; i++) {
      const p = Math.min(1, Math.max(0, probs[i]));
      const b = Math.min(numBins - 1, Math.floor(p * numBins));
      counts[b]++;
      confSum[b] += p;
      accSum[b] += labels[i];
    }
    let ece = 0;
    for (let b = 0; b < numBins; b++) {
      if (counts[b] > 0) {
        ece += (counts[b] / probs.length) * Math.abs(accSum[b] / counts[b] - confSum[b] / counts[b]);
      }
    }
    return ece;
  }

  // -------------------------------------------------------------------------
  // Distractor model
  // -------------------------------------------------------------------------

  const DISTRACTOR_FEATURES = [
    'context similarity (TF-IDF cosine)',
    'co-occurrence strength (PMI)',
    'closeness in the text',
    'how often the concept appears',
    'singular or plural fit',
  ];
  const FOLDS = 4;
  const DISTRACTOR_ECE_BINS = 10;
  const RECALL_ECE_BINS = 5;
  const MAX_TRAIN_SENTENCES = 120; // keeps training under a second or so on a whole chapter
  const SINGULAR_CUE = /\b(?:a|an|one|each|every|this|another)\s+(?:\S+\s+)?$/i;
  const PLURAL_CUE = /\b(?:two|three|four|these|those|many|several|few|multiple|both|various)\s+(?:\S+\s+)?$/i;

  function isPlural(name) {
    const last = (String(name).match(/[A-Za-z0-9]+/g) || ['']).pop().toLowerCase();
    return stem(last) !== last;
  }

  // Corpus statistics from a chosen subset of sentences, so that held-out
  // sentences never feed the features they are tested with.
  function buildIndex(stems, ids) {
    const { vectors, idf } = computeTfIdf(ids.map((i) => stems[i]));
    const vecById = new Map(ids.map((id, k) => [id, vectors[k]]));
    const sets = new Map(ids.map((id) => [id, new Set(stems[id])]));
    const cache = new Map();
    const profiles = new Map();

    function occurrences(key) {
      if (!cache.has(key)) {
        const parts = key.split(' ');
        cache.set(key, ids.filter((id) => parts.every((p) => sets.get(id).has(p))));
      }
      return cache.get(key);
    }

    // Average context of a concept, leaving out sentence `skip`. Cached when
    // the concept is not in that sentence anyway (every wrong candidate).
    function profile(key, skip) {
      const all = occurrences(key);
      const leaveOut = all.includes(skip);
      if (!leaveOut && profiles.has(key)) return profiles.get(key);
      const occ = leaveOut ? all.filter((id) => id !== skip) : all;
      const own = new Set(key.split(' '));
      const centroid = new Map();
      const together = new Map();
      for (const id of occ) {
        for (const [k, v] of vecById.get(id)) {
          if (own.has(k)) continue;
          centroid.set(k, (centroid.get(k) || 0) + v / occ.length);
          together.set(k, (together.get(k) || 0) + 1);
        }
      }
      let sq = 0;
      for (const v of centroid.values()) sq += v * v;
      const out = { occ, centroid, together, norm: Math.sqrt(sq) };
      if (!leaveOut) profiles.set(key, out);
      return out;
    }

    return { idf, sets, occurrences, profile };
  }

  function contextVector(index, stemsOfSentence, hiddenKey) {
    const hidden = new Set(hiddenKey.split(' '));
    const vec = new Map();
    for (const s of new Set(stemsOfSentence)) {
      if (!hidden.has(s) && index.idf.has(s)) vec.set(s, index.idf.get(s));
    }
    return vec;
  }

  function distractorFeatures(index, ctx, candidate) {
    const { occ, centroid, together, norm } = index.profile(candidate.key, ctx.id);
    const total = index.sets.size;
    const here = index.sets.has(ctx.id) ? 1 : 0;

    let dot = 0;
    let ctxSq = 0;
    let pmi = 0;
    for (const [w, v] of ctx.vec) {
      ctxSq += v * v;
      dot += v * (centroid.get(w) || 0);
      const both = together.get(w) || 0;
      if (both > 0) pmi += Math.max(0, Math.log((both * total) / (occ.length * (index.occurrences(w).length - here))));
    }
    const cosine = dot > 0 ? dot / (Math.sqrt(ctxSq) * norm) : 0;
    pmi /= Math.max(1, ctx.vec.size);

    let closeness = 0;
    for (const id of occ) closeness = Math.max(closeness, 1 / Math.abs(id - ctx.id));

    const agreement = ctx.cue === 0 ? 0 : (ctx.cue === 2) === candidate.plural ? 1 : -1;
    return [cosine, pmi, closeness, Math.log(1 + occ.length), agreement];
  }

  function numberCue(textBeforeBlank) {
    if (PLURAL_CUE.test(textBeforeBlank)) return 2;
    if (SINGULAR_CUE.test(textBeforeBlank)) return 1;
    return 0;
  }

  function subsampleIds(ids, maxCount) {
    if (ids.length <= maxCount) return ids;
    const step = ids.length / maxCount;
    return ids.filter((_, k) => Math.floor(k / step) !== Math.floor((k - 1) / step));
  }

  function buildCandidateGroups(sentences, stems, sentIds, cands) {
    const present = (key, i) => key.split(' ').every((p) => stems[i].includes(p));
    const groups = [];
    for (const i of sentIds) {
      const inside = cands.filter((c) => present(c.key, i));
      const outside = cands.filter((c) => !present(c.key, i));
      for (const c of inside) {
        const hit = findPhrase(sentences[i], c.key)[0];
        groups.push({ id: i, truth: c, outside, cue: hit ? numberCue(sentences[i].slice(0, hit.start)) : 0 });
      }
    }
    return groups;
  }

  function buildExamples(stems, index, chosen) {
    const X = [];
    const y = [];
    for (const g of chosen) {
      // The hidden concept must exist somewhere else in the index, or there
      // is nothing to learn from.
      if (!index.occurrences(g.truth.key).some((id) => id !== g.id)) continue;
      const ctx = { id: g.id, vec: contextVector(index, stems[g.id], g.truth.key), cue: g.cue };
      X.push(distractorFeatures(index, ctx, g.truth));
      y.push(1);
      for (const c of g.outside) {
        X.push(distractorFeatures(index, ctx, c));
        y.push(0);
      }
    }
    return { X, y };
  }

  /**
   * Evaluates one fold of strictly fold-local cross-validation: raw sentences
   * are split first, then concepts, candidate distractors, TF-IDF vocabulary
   * and stats, and negative groups are built strictly from training sentences.
   */
  function evaluateDistractorFold(sentences, stems, foldIndex, numFolds, maxConcepts) {
    const allIds = sentences.map((_, i) => i);
    const trainSentIds = allIds.filter((i) => i % numFolds !== foldIndex);
    const testSentIds = allIds.filter((i) => i % numFolds === foldIndex);
    if (trainSentIds.length === 0 || testSentIds.length === 0) return null;

    const trainText = trainSentIds.map((i) => sentences[i]).join(' ');
    const foldConcepts = extractKeyTerms(trainText, maxConcepts);
    const foldCands = foldConcepts.map((c) => ({ key: c.key, plural: isPlural(c.term) }));
    const foldIndexStats = buildIndex(stems, trainSentIds);

    const sampledTrainIds = subsampleIds(trainSentIds, MAX_TRAIN_SENTENCES);
    const sampledTestIds = subsampleIds(testSentIds, MAX_TRAIN_SENTENCES);
    const trainGroups = buildCandidateGroups(sentences, stems, sampledTrainIds, foldCands);
    const testGroups = buildCandidateGroups(sentences, stems, sampledTestIds, foldCands);

    const train = buildExamples(stems, foldIndexStats, trainGroups);
    const test = buildExamples(stems, foldIndexStats, testGroups);
    // Unbalanced logistic regression yields calibrated posterior probabilities.
    const fit = trainLogistic(train.X, train.y, { balanced: false });
    if (!fit) return null;

    const probs = test.X.map((x) => fit.predict(x));
    const modelAuc = auc(probs, test.y);
    if (modelAuc === null) return null;

    return {
      fold: foldIndex,
      trainConceptKeys: foldConcepts.map((c) => c.key),
      vocabSize: foldIndexStats.idf.size,
      weights: fit.weights,
      probs,
      labels: test.y,
      modelAuc,
      cosineAuc: auc(test.X.map((x) => x[0]), test.y),
      n: test.y.length,
      pos: test.y.filter(Boolean).length,
    };
  }

  function trainDistractorModel(text, concepts) {
    const sentences = splitSentences(text);
    const stems = sentences.map((s) => tokenize(s).map(stem));
    const maxConcepts = concepts && concepts.length > 0 ? concepts.length : 30;
    const allIds = sentences.map((_, i) => i);

    // Strictly fold-local 4-fold cross-validation: raw sentences are split
    // BEFORE concept extraction, vocabulary/TF-IDF statistics, and group
    // construction so held-out sentences never leak into training folds.
    const folds = [];
    const oofProbs = [];
    const oofLabels = [];
    for (let f = 0; f < FOLDS; f++) {
      const res = evaluateDistractorFold(sentences, stems, f, FOLDS, maxConcepts);
      if (!res) continue;
      oofProbs.push(...res.probs);
      oofLabels.push(...res.labels);
      folds.push(res);
    }
    const average = (k) => folds.reduce((a, x) => a + x[k], 0) / folds.length;

    // Final deployed model fit on all sentences for live quiz generation.
    const deployedConcepts = concepts && concepts.length > 0 ? concepts : extractKeyTerms(text, maxConcepts);
    const cands = deployedConcepts.map((c) => ({ key: c.key, plural: isPlural(c.term) }));
    const fullIndex = buildIndex(stems, allIds);
    const trainGroups = buildCandidateGroups(sentences, stems, subsampleIds(allIds, MAX_TRAIN_SENTENCES), cands);
    const train = buildExamples(stems, fullIndex, trainGroups);
    const model = trainLogistic(train.X, train.y, { balanced: false });

    return {
      trained: model !== null,
      features: DISTRACTOR_FEATURES,
      weights: model ? model.weights : [],
      metrics: {
        foldLocalCv: true,
        examples: train.y.length,
        positives: train.y.filter(Boolean).length,
        folds: folds.length,
        heldOutExamples: folds.reduce((a, x) => a + x.n, 0),
        heldOutPositives: folds.reduce((a, x) => a + x.pos, 0),
        heldOutAuc: folds.length ? average('modelAuc') : null,
        cosineAuc: folds.length ? average('cosineAuc') : null,
        heldOutBrier: oofProbs.length ? brierScore(oofProbs, oofLabels) : null,
        heldOutEce: oofProbs.length ? expectedCalibrationError(oofProbs, oofLabels, DISTRACTOR_ECE_BINS) : null,
        eceBins: DISTRACTOR_ECE_BINS,
        initialLoss: model ? model.initialLoss : null,
        finalLoss: model ? model.finalLoss : null,
      },
      /** How believable `candidate` is where `hidden` was in sentence `id` (0 to 1). */
      plausibility(candidate, hidden, id) {
        if (!model) return 0;
        const hiddenKey = conceptKey(hidden);
        const hit = findPhrase(sentences[id], hidden)[0];
        const ctx = {
          id,
          vec: contextVector(fullIndex, stems[id], hiddenKey),
          cue: hit ? numberCue(sentences[id].slice(0, hit.start)) : 0,
        };
        return model.predict(distractorFeatures(fullIndex, ctx, { key: conceptKey(candidate), plural: isPlural(candidate) }));
      },
    };
  }

  // -------------------------------------------------------------------------
  // Recall model
  // -------------------------------------------------------------------------

  const MIN_REVIEWS = 20;
  const RECALL_FEATURES = ['ease factor', 'interval', 'repetitions', 'lapses', 'days since review', 'sentence length'];

  function recallFeatures(card, front, now) {
    const elapsed = card.lastReview === null || card.lastReview === undefined
      ? 0
      : Math.max(0, now - card.lastReview) / DAY_MS;
    return [
      card.ease,
      Math.log(1 + card.interval),
      card.repetitions,
      card.lapses || 0,
      Math.log(1 + elapsed),
      String(front || '').split(/\s+/).length / 10,
    ];
  }

  /**
   * log: [{ features, quality, at }] in any order. A grade of 3 or more counts
   * as recalled. Evaluated via out-of-sample temporal validation (oldest 75%
   * -> newest 25%). If the 75%-fit loses to the majority baseline on the
   * newest 25%, the model stays off (reason 'weak'). Otherwise a separate
   * deployed model is refitted on all reviews, with its fit metadata kept
   * distinct from the temporal holdout metrics.
   */
  function trainRecallModel(log) {
    const rows = [...log].sort((a, b) => a.at - b.at);
    const X = rows.map((r) => r.features);
    const y = rows.map((r) => (r.quality >= 3 ? 1 : 0));
    const passes = y.filter(Boolean).length;
    const base = {
      trained: false,
      reason: 'history',
      reviews: rows.length,
      passes,
      needed: MIN_REVIEWS,
      features: RECALL_FEATURES,
      metrics: null,
      deployedFit: null,
    };
    if (rows.length < MIN_REVIEWS || passes === 0 || passes === rows.length) return base;

    const cut = Math.floor(rows.length * 0.75);
    // Unbalanced, so the output reads as a calibrated chance of recall.
    const settings = { l2: 0.3, balanced: false };
    const evalFit = trainLogistic(X.slice(0, cut), y.slice(0, cut), settings);
    if (!evalFit) return base;
    const testX = X.slice(cut);
    const testY = y.slice(cut);
    const testProbs = testX.map((x) => evalFit.predict(x));
    const hits = testProbs.filter((p, i) => (p >= 0.5 ? 1 : 0) === testY[i]).length;
    const majority = y.slice(0, cut).filter(Boolean).length * 2 >= cut ? 1 : 0;
    const metrics = {
      protocol: 'temporal-75-25',
      trainCount: cut,
      heldOut: testY.length,
      accuracy: hits / testY.length,
      majorityAccuracy: testY.filter((v) => v === majority).length / testY.length,
      brier: brierScore(testProbs, testY),
      ece: expectedCalibrationError(testProbs, testY, RECALL_ECE_BINS),
      eceBins: RECALL_ECE_BINS,
    };
    if (metrics.accuracy < metrics.majorityAccuracy) return { ...base, reason: 'weak', metrics };
    const model = trainLogistic(X, y, settings);
    return {
      ...base,
      trained: true,
      reason: null,
      weights: model.weights,
      metrics,
      deployedFit: {
        trainCount: rows.length,
        initialLoss: model.initialLoss,
        finalLoss: model.finalLoss,
        refitOnFullHistory: true,
      },
      predict(card, front, now) { return model.predict(recallFeatures(card, front, now)); },
    };
  }

  const ML = {
    trainLogistic,
    auc,
    brierScore,
    expectedCalibrationError,
    evaluateDistractorFold,
    trainDistractorModel,
    trainRecallModel,
    recallFeatures,
    isPlural,
    DISTRACTOR_FEATURES,
    RECALL_FEATURES,
    MIN_REVIEWS,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = ML;
  } else {
    global.StudyLens.ml = ML;
  }
})(typeof window !== 'undefined' ? window : globalThis);
