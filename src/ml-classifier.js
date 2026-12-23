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

  const { computeTfIdf, tokenize, splitSentences, stem, conceptKey, findPhrase } = NLP;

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
      if (!hidden.has(s)) vec.set(s, index.idf.get(s) || 1);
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

  function trainDistractorModel(text, concepts) {
    const sentences = splitSentences(text);
    const stems = sentences.map((s) => tokenize(s).map(stem));
    const cands = concepts.map((c) => ({ key: c.key, plural: isPlural(c.term) }));
    const allIds = sentences.map((_, i) => i);
    const present = (key, i) => key.split(' ').every((p) => stems[i].includes(p));

    // One group per hidden concept: the true concept (label 1) against every
    // concept that is absent from the sentence (label 0).
    const groups = [];
    const step = Math.max(1, sentences.length / MAX_TRAIN_SENTENCES);
    const trainIds = allIds.filter((i) => Math.floor(i / step) !== Math.floor((i - 1) / step));
    for (const i of trainIds) {
      const inside = cands.filter((c) => present(c.key, i));
      const outside = cands.filter((c) => !present(c.key, i));
      for (const c of inside) {
        const hit = findPhrase(sentences[i], c.key)[0];
        groups.push({ id: i, truth: c, outside, cue: hit ? numberCue(sentences[i].slice(0, hit.start)) : 0 });
      }
    }

    const examples = (index, chosen) => {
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
    };

    // Cross-validation by sentence. AUC is computed inside each fold because
    // scores from different fits are not on one scale.
    const folds = [];
    for (let f = 0; f < FOLDS; f++) {
      const index = buildIndex(stems, allIds.filter((i) => i % FOLDS !== f));
      const train = examples(index, groups.filter((g) => g.id % FOLDS !== f));
      const test = examples(index, groups.filter((g) => g.id % FOLDS === f));
      const fit = trainLogistic(train.X, train.y);
      if (!fit) continue;
      const modelAuc = auc(test.X.map((x) => fit.predict(x)), test.y);
      if (modelAuc === null) continue;
      folds.push({ modelAuc, cosineAuc: auc(test.X.map((x) => x[0]), test.y), n: test.y.length, pos: test.y.filter(Boolean).length });
    }
    const average = (k) => folds.reduce((a, x) => a + x[k], 0) / folds.length;

    const fullIndex = buildIndex(stems, allIds);
    const train = examples(fullIndex, groups);
    const model = trainLogistic(train.X, train.y);

    return {
      trained: model !== null,
      features: DISTRACTOR_FEATURES,
      weights: model ? model.weights : [],
      metrics: {
        examples: train.y.length,
        positives: train.y.filter(Boolean).length,
        folds: folds.length,
        heldOutExamples: folds.reduce((a, x) => a + x.n, 0),
        heldOutPositives: folds.reduce((a, x) => a + x.pos, 0),
        heldOutAuc: folds.length ? average('modelAuc') : null,
        cosineAuc: folds.length ? average('cosineAuc') : null,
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
   * as recalled. Tested on the newest quarter of reviews, which the evaluated
   * model never saw. If it loses to always guessing the usual result it stays
   * off (reason 'weak'). Otherwise it is refit on everything.
   */
  function trainRecallModel(log) {
    const rows = [...log].sort((a, b) => a.at - b.at);
    const X = rows.map((r) => r.features);
    const y = rows.map((r) => (r.quality >= 3 ? 1 : 0));
    const passes = y.filter(Boolean).length;
    const base = { trained: false, reason: 'history', reviews: rows.length, passes, needed: MIN_REVIEWS, features: RECALL_FEATURES, metrics: null };
    if (rows.length < MIN_REVIEWS || passes === 0 || passes === rows.length) return base;

    const cut = Math.floor(rows.length * 0.75);
    // Unbalanced, so the output reads as a chance of recall.
    const settings = { l2: 0.3, balanced: false };
    const evalFit = trainLogistic(X.slice(0, cut), y.slice(0, cut), settings);
    if (!evalFit) return base;
    const testY = y.slice(cut);
    const hits = X.slice(cut).filter((x, i) => (evalFit.predict(x) >= 0.5 ? 1 : 0) === testY[i]).length;
    const majority = y.slice(0, cut).filter(Boolean).length * 2 >= cut ? 1 : 0;
    const metrics = {
      heldOut: testY.length,
      accuracy: hits / testY.length,
      majorityAccuracy: testY.filter((v) => v === majority).length / testY.length,
    };
    if (metrics.accuracy < metrics.majorityAccuracy) return { ...base, reason: 'weak', metrics };
    const model = trainLogistic(X, y, settings);
    return {
      ...base,
      trained: true,
      reason: null,
      weights: model.weights,
      metrics,
      predict(card, front, now) { return model.predict(recallFeatures(card, front, now)); },
    };
  }

  const ML = {
    trainLogistic,
    auc,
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
