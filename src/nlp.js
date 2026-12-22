/**
 * StudyLens AI - Client-Side NLP Engine
 * Pure deterministic JavaScript. Zero external dependencies.
 * TF-IDF + TextRank extractive summarizer, key-concept graph builder,
 * cosine-similarity distractor ranking.
 * Works in Node.js (tests) and browser (window.StudyLens).
 */

(function (global) {
  'use strict';

  // -------------------------------------------------------------------------
  // Tokenizer
  // -------------------------------------------------------------------------

  const STOPWORDS = new Set([
    'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'any', 'can',
    'had', 'her', 'was', 'one', 'our', 'out', 'day', 'get', 'has', 'him',
    'his', 'how', 'its', 'may', 'new', 'now', 'old', 'see', 'two', 'way',
    'who', 'boy', 'did', 'she', 'use', 'each', 'which', 'their',
    'said', 'what', 'when', 'where', 'will', 'with', 'this', 'that', 'from',
    'they', 'know', 'want', 'been', 'good', 'much', 'some', 'than', 'then',
    'them', 'these', 'could', 'into', 'only', 'over', 'such', 'also', 'after',
    'most', 'other', 'about', 'would', 'there', 'should', 'because', 'through',
    'between', 'under', 'while', 'along', 'being', 'both', 'during', 'before',
    'above', 'below', 'again', 'against', 'once', 'here', 'why', 'all',
    'any', 'both', 'each', 'few', 'more', 'most', 'other', 'some', 'such',
    'nor', 'too', 'very', 'can', 'just', 'should', 'now', 'is', 'am', 'are',
    'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'having',
    'do', 'does', 'did', 'doing', 'a', 'an', 'the', 'and', 'but', 'if',
    'or', 'because', 'as', 'until', 'while', 'of', 'at', 'by', 'for',
    'with', 'about', 'against', 'between', 'into', 'through', 'during',
    'before', 'after', 'above', 'below', 'to', 'from', 'up', 'down', 'in',
    'out', 'on', 'off', 'over', 'under', 'again', 'further', 'then', 'once',
    'here', 'there', 'when', 'where', 'why', 'how', 'all', 'any', 'both',
    'each', 'few', 'more', 'most', 'other', 'some', 'such', 'no', 'nor',
    'not', 'only', 'own', 'same', 'so', 'than', 'too', 'very', 's', 't',
    'don', 'now', 'ai',
  ]);

  function tokenize(text, extraStopwords) {
    if (typeof text !== 'string') return [];
    const stop = extraStopwords ? new Set([...STOPWORDS, ...extraStopwords]) : STOPWORDS;
    return text
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/[\s-]+/)
      .filter((w) => w.length >= 3 && !stop.has(w) && !/^\d+$/.test(w));
  }

  function splitSentences(text) {
    if (typeof text !== 'string') return [];
    return text
      .replace(/\s+/g, ' ')
      .split(/(?<=[.!?])\s+(?=[A-Z])/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  }

  // -------------------------------------------------------------------------
  // Term frequency / TF-IDF
  // -------------------------------------------------------------------------

  function termFrequency(tokens) {
    const tf = new Map();
    for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
    return tf;
  }

  function computeTfIdf(documents) {
    const N = documents.length;
    const df = new Map();
    const tfMaps = documents.map((doc) => {
      const tf = termFrequency(doc);
      for (const term of tf.keys()) df.set(term, (df.get(term) || 0) + 1);
      return tf;
    });

    const idf = new Map();
    for (const [term, count] of df) {
      idf.set(term, Math.log((1 + N) / (1 + count)) + 1);
    }

    const vocabulary = [...df.keys()].sort();

    const vectors = tfMaps.map((tf) => {
      const vec = new Map();
      for (const [term, count] of tf) {
        const tfWeight = 1 + Math.log(count);
        vec.set(term, tfWeight * (idf.get(term) || 0));
      }
      return vec;
    });

    return { vectors, vocabulary, idf };
  }

  function normalizeVector(vec) {
    let sumSq = 0;
    for (const v of vec.values()) sumSq += v * v;
    const norm = Math.sqrt(sumSq);
    if (norm === 0) return new Map();
    const out = new Map();
    for (const [k, v] of vec) out.set(k, v / norm);
    return out;
  }

  // -------------------------------------------------------------------------
  // Cosine similarity
  // -------------------------------------------------------------------------

  function cosineSimilarity(a, b) {
    let dot = 0;
    const [smaller, larger] = a.size <= b.size ? [a, b] : [b, a];
    for (const [k, v] of smaller) {
      const other = larger.get(k);
      if (other !== undefined) dot += v * other;
    }
    let normA = 0;
    for (const v of a.values()) normA += v * v;
    let normB = 0;
    for (const v of b.values()) normB += v * v;
    const denom = Math.sqrt(normA) * Math.sqrt(normB);
    if (denom === 0) return 0;
    return dot / denom;
  }

  // -------------------------------------------------------------------------
  // TextRank
  // -------------------------------------------------------------------------

  function textRank(sentenceTokens, opts) {
    opts = opts || {};
    const damping = opts.damping !== undefined ? opts.damping : 0.85;
    const maxIter = opts.maxIter !== undefined ? opts.maxIter : 100;
    const tol = opts.tol !== undefined ? opts.tol : 1e-6;

    const graph = new Map();
    for (const tokens of sentenceTokens) {
      const unique = [...new Set(tokens)];
      for (let i = 0; i < unique.length; i++) {
        if (!graph.has(unique[i])) graph.set(unique[i], new Map());
        for (let j = 0; j < unique.length; j++) {
          if (i === j) continue;
          const a = unique[i];
          const b = unique[j];
          const edges = graph.get(a);
          edges.set(b, (edges.get(b) || 0) + 1);
        }
      }
    }

    const nodes = [...graph.keys()];
    const N = nodes.length;
    if (N === 0) return { scores: new Map(), graph, iterations: 0, converged: true };

    let scores = new Map(nodes.map((n) => [n, 1 / N]));
    let iterations = 0;
    let converged = false;

    for (let iter = 0; iter < maxIter; iter++) {
      iterations = iter + 1;
      const next = new Map();
      let maxDiff = 0;

      // Dangling nodes (no out-edges) would leak rank mass. Redistribute
      // d * danglingSum / N evenly across all N nodes so the total rank
      // mass is conserved (scores sum to 1) even with isolated nodes.
      let danglingSum = 0;
      for (const [node, outEdges] of graph) {
        let outWeightSum = 0;
        for (const w of outEdges.values()) outWeightSum += w;
        if (outWeightSum === 0) danglingSum += scores.get(node) || 0;
      }
      const danglingShare = (damping * danglingSum) / N;

      for (const node of nodes) {
        let rankSum = 0;
        for (const [other, outEdges] of graph) {
          if (other === node) continue;
          const weightToNode = outEdges.get(node);
          if (weightToNode === undefined) continue;
          let outWeightSum = 0;
          for (const w of outEdges.values()) outWeightSum += w;
          if (outWeightSum === 0) continue;
          rankSum += (scores.get(other) || 0) * (weightToNode / outWeightSum);
        }
        const newScore = (1 - damping) / N + damping * rankSum + danglingShare;
        next.set(node, newScore);
        const diff = Math.abs(newScore - (scores.get(node) || 0));
        if (diff > maxDiff) maxDiff = diff;
      }

      scores = next;
      if (maxDiff < tol) {
        converged = true;
        break;
      }
    }

    return { scores, graph, iterations, converged };
  }

  function extractKeyTerms(text, topK) {
    topK = topK || 10;
    const sentences = splitSentences(text);
    const sentenceTokens = sentences.map((s) => tokenize(s));
    const allTokens = sentenceTokens.flat();
    if (allTokens.length === 0) return [];

    const tfidfResult = computeTfIdf(sentenceTokens);
    const vectors = tfidfResult.vectors;
    const tfidfAgg = new Map();
    for (const vec of vectors) {
      for (const [term, weight] of vec) {
        tfidfAgg.set(term, (tfidfAgg.get(term) || 0) + weight);
      }
    }

    const trResult = textRank(sentenceTokens);
    const trScores = trResult.scores;

    const tfidfMax = Math.max(...tfidfAgg.values(), 1e-9);
    const trMax = Math.max(...trScores.values(), 1e-9);

    const combined = [];
    for (const [term, tfidfVal] of tfidfAgg) {
      const trVal = trScores.get(term) || 0;
      const score = 0.5 * (tfidfVal / tfidfMax) + 0.5 * (trVal / trMax);
      combined.push({ term, score, tfidf: tfidfVal, textrank: trVal });
    }

    combined.sort((a, b) => b.score - a.score || a.term.localeCompare(b.term));
    return combined.slice(0, topK);
  }

  function summarize(text, topK) {
    topK = topK || 3;
    const sentences = splitSentences(text);
    if (sentences.length === 0) return [];
    const sentenceTokens = sentences.map((s) => tokenize(s));
    const tfidfResult = computeTfIdf(sentenceTokens);
    const vectors = tfidfResult.vectors;
    const trResult = textRank(sentenceTokens);
    const trScores = trResult.scores;

    const scored = sentences.map((sentence, index) => {
      const tokens = sentenceTokens[index];
      let score = 0;
      const vec = vectors[index];
      for (const t of new Set(tokens)) {
        score += vec.get(t) || 0;
        score += (trScores.get(t) || 0) * 2;
      }
      score = score / Math.sqrt(Math.max(tokens.length, 1));
      return { sentence, score, index };
    });

    scored.sort((a, b) => b.score - a.score || a.index - b.index);
    const top = scored.slice(0, topK);
    top.sort((a, b) => a.index - b.index);
    return top;
  }

  function buildConceptGraph(text, maxNodes) {
    maxNodes = maxNodes || 12;
    const keyTerms = extractKeyTerms(text, maxNodes);
    const topTerms = new Set(keyTerms.map((k) => k.term));
    const sentences = splitSentences(text);
    const sentenceTokens = sentences.map((s) =>
      tokenize(s).filter((t) => topTerms.has(t))
    );

    const edgeMap = new Map();
    for (const tokens of sentenceTokens) {
      const unique = [...new Set(tokens)];
      for (let i = 0; i < unique.length; i++) {
        for (let j = i + 1; j < unique.length; j++) {
          const a = unique[i];
          const b = unique[j];
          const key = a < b ? a + '|||' + b : b + '|||' + a;
          edgeMap.set(key, (edgeMap.get(key) || 0) + 1);
        }
      }
    }

    const nodes = keyTerms.map((k) => ({ id: k.term, label: k.term, score: k.score }));
    const edges = [];
    for (const [key, weight] of edgeMap) {
      const parts = key.split('|||');
      edges.push({ source: parts[0], target: parts[1], weight });
    }
    edges.sort((x, y) => y.weight - x.weight);

    return { nodes, edges };
  }

  function extractDefinitions(text) {
    const sentences = splitSentences(text);
    const defs = [];
    const pattern = /^([A-Z][A-Za-z0-9 -]{2,40})\s+(?:is|are|refers to|means|describes|denotes)\s+(.+)$/;
    for (const s of sentences) {
      const m = s.match(pattern);
      if (m) {
        defs.push({ term: m[1].trim(), definition: s });
      }
    }
    return defs;
  }

  function extractCausalRelations(text) {
    const sentences = splitSentences(text);
    const connectives = ['because', 'therefore', 'thus', 'consequently', 'leads to', 'results in', 'causes', 'due to', 'as a result'];
    const relations = [];
    for (const s of sentences) {
      const lower = s.toLowerCase();
      for (const c of connectives) {
        const idx = lower.indexOf(c);
        if (idx > 0) {
          const cause = s.slice(0, idx).trim();
          const effect = s.slice(idx + c.length).trim();
          if (cause.length > 3 && effect.length > 3) {
            relations.push({ cause, effect, sentence: s, connective: c });
          }
          break;
        }
      }
    }
    return relations;
  }

  // -------------------------------------------------------------------------
  // Export
  // -------------------------------------------------------------------------

  const NLP = {
    tokenize,
    splitSentences,
    termFrequency,
    computeTfIdf,
    normalizeVector,
    cosineSimilarity,
    textRank,
    extractKeyTerms,
    summarize,
    buildConceptGraph,
    extractDefinitions,
    extractCausalRelations,
    STOPWORDS,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = NLP;
  } else {
    global.StudyLens = global.StudyLens || {};
    global.StudyLens.nlp = NLP;
    // Also expose top-level for convenience
    Object.assign(global.StudyLens, NLP);
  }
})(typeof window !== 'undefined' ? window : globalThis);
