'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert');
const {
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
} = require('../src/nlp.js');

// ---------------------------------------------------------------------------
// Tokenizer tests
// ---------------------------------------------------------------------------

describe('tokenize', () => {
  test('returns empty array for non-string input', () => {
    assert.deepStrictEqual(tokenize(null), []);
    assert.deepStrictEqual(tokenize(undefined), []);
    assert.deepStrictEqual(tokenize(42), []);
    assert.deepStrictEqual(tokenize({}), []);
  });

  test('returns empty array for empty string', () => {
    assert.deepStrictEqual(tokenize(''), []);
    assert.deepStrictEqual(tokenize('   '), []);
  });

  test('lowercases all tokens', () => {
    const tokens = tokenize('Hello WORLD Foo');
    assert.ok(tokens.every((t) => t === t.toLowerCase()));
  });

  test('removes punctuation', () => {
    const tokens = tokenize('hello, world! foo... bar?');
    assert.ok(tokens.includes('hello'));
    assert.ok(tokens.includes('world'));
    assert.ok(!tokens.some((t) => t.includes(',') || t.includes('!') || t.includes('.')));
  });

  test('filters stopwords', () => {
    const tokens = tokenize('the quick brown fox and the lazy dog');
    assert.ok(!tokens.includes('the'));
    assert.ok(!tokens.includes('and'));
    assert.ok(tokens.includes('quick'));
    assert.ok(tokens.includes('brown'));
  });

  test('filters tokens shorter than 3 characters', () => {
    const tokens = tokenize('a an the cat dog sun fun run');
    assert.ok(!tokens.includes('a'));
    assert.ok(!tokens.includes('an'));
    assert.ok(!tokens.includes('cat' === 'cat' ? '' : ''));
    assert.ok(tokens.includes('cat'));
    assert.ok(tokens.includes('dog'));
    assert.ok(tokens.includes('sun'));
  });

  test('filters pure numbers', () => {
    const tokens = tokenize('chapter 42 section 100 introduction');
    assert.ok(!tokens.includes('42'));
    assert.ok(!tokens.includes('100'));
    assert.ok(tokens.includes('chapter'));
    assert.ok(tokens.includes('section'));
  });

  test('handles hyphenated words', () => {
    const tokens = tokenize('well-known fact-based reasoning');
    assert.ok(tokens.includes('well'));
    assert.ok(tokens.includes('known'));
    assert.ok(tokens.includes('fact'));
    assert.ok(tokens.includes('based'));
  });

  test('accepts extra stopwords', () => {
    const tokens = tokenize('photosynthesis is amazing', new Set(['photosynthesis']));
    assert.ok(!tokens.includes('photosynthesis'));
    assert.ok(tokens.includes('amazing'));
  });

  test('is deterministic', () => {
    const text = 'The mitochondria produces ATP through oxidative phosphorylation.';
    assert.deepStrictEqual(tokenize(text), tokenize(text));
  });

  test('handles unicode and special characters', () => {
    const tokens = tokenize('caf\u00e9 na\u00efve r\u00e9sum\u00e9');
    assert.ok(Array.isArray(tokens));
  });

  test('handles newlines and tabs', () => {
    const tokens = tokenize('alpha beta\ngamma delta\tepsilon zeta');
    assert.ok(tokens.includes('alpha'));
    assert.ok(tokens.includes('beta'));
    assert.ok(tokens.includes('gamma'));
    assert.ok(tokens.includes('delta'));
    assert.ok(tokens.includes('epsilon'));
    assert.ok(tokens.includes('zeta'));
  });
});

// ---------------------------------------------------------------------------
// Sentence splitting tests
// ---------------------------------------------------------------------------

describe('splitSentences', () => {
  test('returns empty array for non-string', () => {
    assert.deepStrictEqual(splitSentences(null), []);
    assert.deepStrictEqual(splitSentences(123), []);
  });

  test('splits on period followed by capital letter', () => {
    const sentences = splitSentences('First sentence. Second sentence. Third sentence.');
    assert.strictEqual(sentences.length, 3);
  });

  test('splits on question marks', () => {
    const sentences = splitSentences('Is this true? Yes it is. Maybe not.');
    assert.strictEqual(sentences.length, 3);
  });

  test('splits on exclamation marks', () => {
    const sentences = splitSentences('Wow! That is amazing. Incredible.');
    assert.strictEqual(sentences.length, 3);
  });

  test('handles single sentence', () => {
    const sentences = splitSentences('Only one sentence here.');
    assert.strictEqual(sentences.length, 1);
  });

  test('handles empty string', () => {
    assert.deepStrictEqual(splitSentences(''), []);
  });

  test('collapses whitespace', () => {
    const sentences = splitSentences('Too   many    spaces.  Another   one.');
    assert.strictEqual(sentences.length, 2);
    assert.ok(!sentences[0].includes('  '));
  });

  test('is deterministic', () => {
    const text = 'Alpha beta. Gamma delta. Epsilon zeta.';
    assert.deepStrictEqual(splitSentences(text), splitSentences(text));
  });
});

// ---------------------------------------------------------------------------
// Term frequency tests
// ---------------------------------------------------------------------------

describe('termFrequency', () => {
  test('counts single occurrence', () => {
    const tf = termFrequency(['apple']);
    assert.strictEqual(tf.get('apple'), 1);
  });

  test('counts multiple occurrences', () => {
    const tf = termFrequency(['apple', 'banana', 'apple', 'apple']);
    assert.strictEqual(tf.get('apple'), 3);
    assert.strictEqual(tf.get('banana'), 1);
  });

  test('returns empty map for empty input', () => {
    const tf = termFrequency([]);
    assert.strictEqual(tf.size, 0);
  });

  test('handles all unique terms', () => {
    const tf = termFrequency(['a', 'b', 'c']);
    assert.strictEqual(tf.size, 3);
    assert.strictEqual(tf.get('a'), 1);
    assert.strictEqual(tf.get('b'), 1);
    assert.strictEqual(tf.get('c'), 1);
  });
});

// ---------------------------------------------------------------------------
// TF-IDF tests
// ---------------------------------------------------------------------------

describe('computeTfIdf', () => {
  test('returns vectors array matching documents length', () => {
    const docs = [['apple', 'banana'], ['banana', 'cherry']];
    const result = computeTfIdf(docs);
    assert.strictEqual(result.vectors.length, 2);
  });

  test('builds sorted vocabulary', () => {
    const docs = [['zebra', 'apple'], ['banana']];
    const result = computeTfIdf(docs);
    assert.deepStrictEqual(result.vocabulary, ['apple', 'banana', 'zebra']);
  });

  test('computes IDF for each term', () => {
    const docs = [['apple', 'banana'], ['banana', 'cherry']];
    const result = computeTfIdf(docs);
    assert.ok(result.idf.has('apple'));
    assert.ok(result.idf.has('banana'));
    assert.ok(result.idf.has('cherry'));
  });

  test('terms appearing in all documents have lower IDF', () => {
    const docs = [['common', 'unique1'], ['common', 'unique2']];
    const result = computeTfIdf(docs);
    const commonIdf = result.idf.get('common');
    const uniqueIdf = result.idf.get('unique1');
    assert.ok(commonIdf < uniqueIdf);
  });

  test('handles empty documents array', () => {
    const result = computeTfIdf([]);
    assert.strictEqual(result.vectors.length, 0);
    assert.strictEqual(result.vocabulary.length, 0);
  });

  test('handles single document', () => {
    const result = computeTfIdf([['apple', 'banana', 'apple']]);
    assert.strictEqual(result.vectors.length, 1);
    assert.ok(result.vectors[0].has('apple'));
  });

  test('sublinear TF scaling: higher count gives higher weight', () => {
    const docs = [['apple', 'apple', 'apple', 'banana']];
    const result = computeTfIdf(docs);
    const vec = result.vectors[0];
    assert.ok(vec.get('apple') > vec.get('banana'));
  });

  test('is deterministic', () => {
    const docs = [['alpha', 'beta'], ['beta', 'gamma']];
    const r1 = computeTfIdf(docs);
    const r2 = computeTfIdf(docs);
    assert.deepStrictEqual(r1.vocabulary, r2.vocabulary);
    assert.strictEqual(r1.vectors[0].get('alpha'), r2.vectors[0].get('alpha'));
  });

  test('IDF is always positive', () => {
    const docs = [['a', 'b'], ['b', 'c'], ['c', 'a']];
    const result = computeTfIdf(docs);
    for (const v of result.idf.values()) {
      assert.ok(v > 0);
    }
  });
});

// ---------------------------------------------------------------------------
// Vector normalization tests
// ---------------------------------------------------------------------------

describe('normalizeVector', () => {
  test('produces unit length vector', () => {
    const vec = new Map([['a', 3], ['b', 4]]);
    const normalized = normalizeVector(vec);
    let sumSq = 0;
    for (const v of normalized.values()) sumSq += v * v;
    assert.ok(Math.abs(Math.sqrt(sumSq) - 1) < 1e-10);
  });

  test('handles zero vector', () => {
    const vec = new Map([['a', 0], ['b', 0]]);
    const normalized = normalizeVector(vec);
    assert.strictEqual(normalized.size, 0);
  });

  test('handles empty vector', () => {
    const normalized = normalizeVector(new Map());
    assert.strictEqual(normalized.size, 0);
  });

  test('preserves proportional relationships', () => {
    const vec = new Map([['a', 2], ['b', 4]]);
    const normalized = normalizeVector(vec);
    const ratio = normalized.get('b') / normalized.get('a');
    assert.ok(Math.abs(ratio - 2) < 1e-10);
  });

  test('single element vector normalizes to 1', () => {
    const vec = new Map([['a', 5]]);
    const normalized = normalizeVector(vec);
    assert.ok(Math.abs(normalized.get('a') - 1) < 1e-10);
  });
});

// ---------------------------------------------------------------------------
// Cosine similarity tests
// ---------------------------------------------------------------------------

describe('cosineSimilarity', () => {
  test('identical vectors have similarity 1', () => {
    const a = new Map([['x', 1], ['y', 2]]);
    const b = new Map([['x', 1], ['y', 2]]);
    assert.ok(Math.abs(cosineSimilarity(a, b) - 1) < 1e-10);
  });

  test('orthogonal vectors have similarity 0', () => {
    const a = new Map([['x', 1]]);
    const b = new Map([['y', 1]]);
    assert.strictEqual(cosineSimilarity(a, b), 0);
  });

  test('empty vectors have similarity 0', () => {
    assert.strictEqual(cosineSimilarity(new Map(), new Map()), 0);
    assert.strictEqual(cosineSimilarity(new Map([['a', 1]]), new Map()), 0);
  });

  test('is symmetric', () => {
    const a = new Map([['x', 1], ['y', 2], ['z', 3]]);
    const b = new Map([['x', 3], ['y', 2], ['z', 1]]);
    assert.ok(Math.abs(cosineSimilarity(a, b) - cosineSimilarity(b, a)) < 1e-10);
  });

  test('partial overlap gives intermediate similarity', () => {
    const a = new Map([['x', 1], ['y', 1]]);
    const b = new Map([['y', 1], ['z', 1]]);
    const sim = cosineSimilarity(a, b);
    assert.ok(sim > 0 && sim < 1);
  });

  test('scaled vectors have same similarity as unscaled', () => {
    const a = new Map([['x', 1], ['y', 2]]);
    const b = new Map([['x', 2], ['y', 4]]);
    const c = new Map([['x', 10], ['y', 20]]);
    assert.ok(Math.abs(cosineSimilarity(a, b) - cosineSimilarity(a, c)) < 1e-10);
  });

  test('result is bounded in [-1, 1]', () => {
    const a = new Map([['x', 5], ['y', -3]]);
    const b = new Map([['x', -2], ['y', 7]]);
    const sim = cosineSimilarity(a, b);
    assert.ok(sim >= -1 && sim <= 1);
  });

  test('handles large vectors', () => {
    const a = new Map();
    const b = new Map();
    // Deterministic seeded LCG (Math.imul based) for reproducible values
    let seed = 123456789;
    const nextValue = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 1000; i++) {
      a.set('term' + i, nextValue());
      b.set('term' + i, nextValue());
    }
    const sim = cosineSimilarity(a, b);
    assert.ok(sim >= -1 && sim <= 1);
  });

  test('is deterministic', () => {
    const a = new Map([['x', 1.5], ['y', 2.5]]);
    const b = new Map([['x', 3.5], ['y', 0.5]]);
    assert.strictEqual(cosineSimilarity(a, b), cosineSimilarity(a, b));
  });
});

// ---------------------------------------------------------------------------
// TextRank tests
// ---------------------------------------------------------------------------

describe('textRank', () => {
  test('returns empty scores for empty input', () => {
    const result = textRank([]);
    assert.strictEqual(result.scores.size, 0);
    assert.strictEqual(result.converged, true);
  });

  test('assigns scores to all unique terms', () => {
    const result = textRank([['apple', 'banana'], ['banana', 'cherry']]);
    assert.ok(result.scores.has('apple'));
    assert.ok(result.scores.has('banana'));
    assert.ok(result.scores.has('cherry'));
  });

  test('scores sum to approximately 1', () => {
    const result = textRank([['a', 'b', 'c'], ['b', 'c', 'd'], ['c', 'd', 'e']]);
    let sum = 0;
    for (const v of result.scores.values()) sum += v;
    assert.ok(Math.abs(sum - 1) < 0.01);
  });

  test('converges within maxIter', () => {
    const result = textRank([['a', 'b'], ['b', 'c'], ['c', 'a']], { maxIter: 200 });
    assert.ok(result.iterations <= 200);
    assert.ok(result.converged);
  });

  test('central node gets higher score', () => {
    // 'hub' co-occurs with everything; others only with hub
    const result = textRank([
      ['hub', 'spoke1'],
      ['hub', 'spoke2'],
      ['hub', 'spoke3'],
      ['hub', 'spoke4'],
    ]);
    const hubScore = result.scores.get('hub');
    const spokeScore = result.scores.get('spoke1');
    assert.ok(hubScore > spokeScore);
  });

  test('respects damping factor', () => {
    const tokens = [['a', 'b'], ['b', 'c']];
    const r1 = textRank(tokens, { damping: 0.85 });
    const r2 = textRank(tokens, { damping: 0.5 });
    // Different damping should produce different scores
    assert.notStrictEqual(r1.scores.get('a'), r2.scores.get('a'));
  });

  test('builds symmetric co-occurrence graph', () => {
    const result = textRank([['apple', 'banana']]);
    const appleEdges = result.graph.get('apple');
    const bananaEdges = result.graph.get('banana');
    assert.strictEqual(appleEdges.get('banana'), 1);
    assert.strictEqual(bananaEdges.get('apple'), 1);
  });

  test('weights edges by co-occurrence count', () => {
    const result = textRank([['a', 'b'], ['a', 'b'], ['a', 'c']]);
    assert.strictEqual(result.graph.get('a').get('b'), 2);
    assert.strictEqual(result.graph.get('a').get('c'), 1);
  });

  test('handles single sentence', () => {
    const result = textRank([['only', 'one', 'sentence']]);
    assert.strictEqual(result.scores.size, 3);
  });

  test('handles single token sentences', () => {
    const result = textRank([['alpha'], ['beta'], ['gamma']]);
    // No co-occurrence edges, scores should be uniform
    assert.strictEqual(result.scores.size, 3);
  });

  test('is deterministic', () => {
    const tokens = [['x', 'y', 'z'], ['y', 'z', 'w']];
    const r1 = textRank(tokens);
    const r2 = textRank(tokens);
    assert.strictEqual(r1.scores.get('x'), r2.scores.get('x'));
    assert.strictEqual(r1.iterations, r2.iterations);
  });

  test('convergence tolerance is respected', () => {
    const tokens = [['a', 'b'], ['b', 'c'], ['c', 'd']];
    const strict = textRank(tokens, { tol: 1e-10, maxIter: 500 });
    const loose = textRank(tokens, { tol: 1e-2, maxIter: 500 });
    assert.ok(strict.iterations >= loose.iterations);
  });

  test('conserves rank mass with an isolated node (regression)', () => {
    // 'c' appears alone: dangling node with no in or out edges
    const result = textRank([['a', 'b'], ['c']]);
    let sum = 0;
    for (const v of result.scores.values()) sum += v;
    assert.ok(Math.abs(sum - 1) < 1e-9, 'rank sum was ' + sum);
    assert.ok(result.scores.get('c') > 0);
  });

  test('conserves rank mass when all nodes are isolated (regression)', () => {
    const result = textRank([['alpha'], ['beta'], ['gamma']]);
    let sum = 0;
    for (const v of result.scores.values()) sum += v;
    assert.ok(Math.abs(sum - 1) < 1e-9, 'rank sum was ' + sum);
    // No edges at all: scores stay uniform at 1/N
    for (const v of result.scores.values()) {
      assert.ok(Math.abs(v - 1 / 3) < 1e-9);
    }
  });

  test('conserves rank mass in a mixed connected and isolated graph (regression)', () => {
    const result = textRank([['a', 'b', 'c'], ['d', 'e'], ['f']]);
    let sum = 0;
    for (const v of result.scores.values()) sum += v;
    assert.ok(Math.abs(sum - 1) < 1e-9, 'rank sum was ' + sum);
    assert.strictEqual(result.scores.size, 6);
  });
});

// ---------------------------------------------------------------------------
// Key term extraction tests
// ---------------------------------------------------------------------------

describe('extractKeyTerms', () => {
  const sampleText = 'Photosynthesis is the process by which plants convert sunlight into energy. Chlorophyll absorbs light in the chloroplast. The Calvin cycle fixes carbon dioxide into glucose. Photosynthesis produces oxygen as a byproduct.';

  test('returns array of scored terms', () => {
    const terms = extractKeyTerms(sampleText, 5);
    assert.ok(Array.isArray(terms));
    assert.ok(terms.length > 0);
    assert.ok(terms[0].hasOwnProperty('term'));
    assert.ok(terms[0].hasOwnProperty('score'));
    assert.ok(terms[0].hasOwnProperty('tfidf'));
    assert.ok(terms[0].hasOwnProperty('textrank'));
  });

  test('respects topK limit', () => {
    const terms = extractKeyTerms(sampleText, 3);
    assert.ok(terms.length <= 3);
  });

  test('returns sorted by descending score', () => {
    const terms = extractKeyTerms(sampleText, 10);
    for (let i = 1; i < terms.length; i++) {
      assert.ok(terms[i - 1].score >= terms[i].score);
    }
  });

  test('returns empty array for empty text', () => {
    assert.deepStrictEqual(extractKeyTerms(''), []);
    assert.deepStrictEqual(extractKeyTerms('the and but'), []);
  });

  test('frequent domain terms rank highly', () => {
    const terms = extractKeyTerms(sampleText, 10);
    const topTerms = terms.map((t) => t.term);
    assert.ok(topTerms.includes('photosynthesis') || topTerms.includes('chlorophyll') || topTerms.includes('calvin'));
  });

  test('is deterministic', () => {
    const r1 = extractKeyTerms(sampleText, 5);
    const r2 = extractKeyTerms(sampleText, 5);
    assert.deepStrictEqual(r1, r2);
  });

  test('scores are between 0 and 1', () => {
    const terms = extractKeyTerms(sampleText, 10);
    for (const t of terms) {
      assert.ok(t.score >= 0 && t.score <= 1);
    }
  });

  test('handles single sentence', () => {
    const terms = extractKeyTerms('Mitochondria produce ATP.', 5);
    assert.ok(terms.length > 0);
  });
});

// ---------------------------------------------------------------------------
// Summarizer tests
// ---------------------------------------------------------------------------

describe('summarize', () => {
  const sampleText = 'The mitochondria is the powerhouse of the cell. It produces ATP through oxidative phosphorylation. Glycolysis occurs in the cytoplasm. The Krebs cycle takes place in the mitochondrial matrix. ATP synthase uses the proton gradient. Oxygen is the final electron acceptor.';

  test('returns array of scored sentences', () => {
    const result = summarize(sampleText, 3);
    assert.ok(Array.isArray(result));
    assert.ok(result.length > 0);
    assert.ok(result[0].hasOwnProperty('sentence'));
    assert.ok(result[0].hasOwnProperty('score'));
    assert.ok(result[0].hasOwnProperty('index'));
  });

  test('respects topK limit', () => {
    const result = summarize(sampleText, 2);
    assert.ok(result.length <= 2);
  });

  test('returns sentences in original order', () => {
    const result = summarize(sampleText, 3);
    for (let i = 1; i < result.length; i++) {
      assert.ok(result[i - 1].index < result[i].index);
    }
  });

  test('returns empty array for empty text', () => {
    assert.deepStrictEqual(summarize(''), []);
  });

  test('handles single sentence text', () => {
    const result = summarize('Only one sentence.', 3);
    assert.strictEqual(result.length, 1);
  });

  test('is deterministic', () => {
    const r1 = summarize(sampleText, 3);
    const r2 = summarize(sampleText, 3);
    assert.deepStrictEqual(r1, r2);
  });

  test('all returned sentences exist in original text', () => {
    const result = summarize(sampleText, 3);
    const originalSentences = splitSentences(sampleText);
    for (const r of result) {
      assert.ok(originalSentences.includes(r.sentence));
    }
  });
});

// ---------------------------------------------------------------------------
// Concept graph tests
// ---------------------------------------------------------------------------

describe('buildConceptGraph', () => {
  const sampleText = 'Photosynthesis converts sunlight into energy. Chlorophyll absorbs light. The Calvin cycle fixes carbon. Photosynthesis produces oxygen. Chlorophyll is essential for photosynthesis.';

  test('returns nodes and edges', () => {
    const graph = buildConceptGraph(sampleText, 8);
    assert.ok(Array.isArray(graph.nodes));
    assert.ok(Array.isArray(graph.edges));
  });

  test('respects maxNodes limit', () => {
    const graph = buildConceptGraph(sampleText, 5);
    assert.ok(graph.nodes.length <= 5);
  });

  test('nodes have id, label, and score', () => {
    const graph = buildConceptGraph(sampleText, 5);
    for (const node of graph.nodes) {
      assert.ok(node.hasOwnProperty('id'));
      assert.ok(node.hasOwnProperty('label'));
      assert.ok(node.hasOwnProperty('score'));
    }
  });

  test('edges have source, target, and weight', () => {
    const graph = buildConceptGraph(sampleText, 8);
    for (const edge of graph.edges) {
      assert.ok(edge.hasOwnProperty('source'));
      assert.ok(edge.hasOwnProperty('target'));
      assert.ok(edge.hasOwnProperty('weight'));
      assert.ok(edge.weight > 0);
    }
  });

  test('edge endpoints reference existing nodes', () => {
    const graph = buildConceptGraph(sampleText, 8);
    const nodeIds = new Set(graph.nodes.map((n) => n.id));
    for (const edge of graph.edges) {
      assert.ok(nodeIds.has(edge.source));
      assert.ok(nodeIds.has(edge.target));
    }
  });

  test('edges sorted by descending weight', () => {
    const graph = buildConceptGraph(sampleText, 8);
    for (let i = 1; i < graph.edges.length; i++) {
      assert.ok(graph.edges[i - 1].weight >= graph.edges[i].weight);
    }
  });

  test('handles empty text', () => {
    const graph = buildConceptGraph('', 5);
    assert.strictEqual(graph.nodes.length, 0);
    assert.strictEqual(graph.edges.length, 0);
  });

  test('is deterministic', () => {
    const g1 = buildConceptGraph(sampleText, 8);
    const g2 = buildConceptGraph(sampleText, 8);
    assert.deepStrictEqual(g1, g2);
  });

  test('no self-loops in edges', () => {
    const graph = buildConceptGraph(sampleText, 8);
    for (const edge of graph.edges) {
      assert.notStrictEqual(edge.source, edge.target);
    }
  });
});

// ---------------------------------------------------------------------------
// Definition extraction tests
// ---------------------------------------------------------------------------

describe('extractDefinitions', () => {
  test('detects "X is Y" pattern', () => {
    const defs = extractDefinitions('Photosynthesis is the process by which plants make food.');
    assert.strictEqual(defs.length, 1);
    assert.strictEqual(defs[0].term, 'Photosynthesis');
  });

  test('detects "X refers to Y" pattern', () => {
    const defs = extractDefinitions('Mitochondria refers to the organelle that produces ATP.');
    assert.strictEqual(defs.length, 1);
  });

  test('detects "X means Y" pattern', () => {
    const defs = extractDefinitions('ATP means adenosine triphosphate.');
    assert.strictEqual(defs.length, 1);
  });

  test('returns empty array when no definitions', () => {
    const defs = extractDefinitions('The cat sat on the mat. It was sunny outside.');
    assert.strictEqual(defs.length, 0);
  });

  test('handles multiple definitions', () => {
    const text = 'Photosynthesis is a process. Chlorophyll is a pigment. ATP is energy.';
    const defs = extractDefinitions(text);
    assert.ok(defs.length >= 2);
  });

  test('returns empty array for empty text', () => {
    assert.deepStrictEqual(extractDefinitions(''), []);
  });

  test('is deterministic', () => {
    const text = 'Photosynthesis is a process. Chlorophyll is a pigment.';
    assert.deepStrictEqual(extractDefinitions(text), extractDefinitions(text));
  });

  test('each definition has term and definition fields', () => {
    const defs = extractDefinitions('Osmosis is the diffusion of water.');
    assert.ok(defs[0].hasOwnProperty('term'));
    assert.ok(defs[0].hasOwnProperty('definition'));
  });
});

// ---------------------------------------------------------------------------
// Causal relation extraction tests
// ---------------------------------------------------------------------------

describe('extractCausalRelations', () => {
  test('detects "because" connective', () => {
    const rels = extractCausalRelations('The plant wilted because it lacked water.');
    assert.strictEqual(rels.length, 1);
    assert.strictEqual(rels[0].connective, 'because');
  });

  test('detects "therefore" connective', () => {
    const rels = extractCausalRelations('It was raining, therefore the ground was wet.');
    assert.strictEqual(rels.length, 1);
    assert.strictEqual(rels[0].connective, 'therefore');
  });

  test('detects "leads to" connective', () => {
    const rels = extractCausalRelations('Friction leads to heat generation.');
    assert.strictEqual(rels.length, 1);
    assert.strictEqual(rels[0].connective, 'leads to');
  });

  test('detects "causes" connective', () => {
    const rels = extractCausalRelations('Smoking causes lung disease.');
    assert.strictEqual(rels.length, 1);
  });

  test('detects "due to" connective', () => {
    const rels = extractCausalRelations('The delay was due to heavy traffic.');
    assert.strictEqual(rels.length, 1);
  });

  test('returns empty array when no causal language', () => {
    const rels = extractCausalRelations('The sky is blue. Grass is green.');
    assert.strictEqual(rels.length, 0);
  });

  test('each relation has cause, effect, sentence, connective', () => {
    const rels = extractCausalRelations('Heat causes expansion.');
    assert.ok(rels[0].hasOwnProperty('cause'));
    assert.ok(rels[0].hasOwnProperty('effect'));
    assert.ok(rels[0].hasOwnProperty('sentence'));
    assert.ok(rels[0].hasOwnProperty('connective'));
  });

  test('handles multiple causal sentences', () => {
    const text = 'Rain causes flooding. Drought results in crop failure.';
    const rels = extractCausalRelations(text);
    assert.ok(rels.length >= 1);
  });

  test('returns empty array for empty text', () => {
    assert.deepStrictEqual(extractCausalRelations(''), []);
  });

  test('is deterministic', () => {
    const text = 'Heat causes expansion. Cold causes contraction.';
    assert.deepStrictEqual(extractCausalRelations(text), extractCausalRelations(text));
  });

  test('cause and effect are non-empty', () => {
    const rels = extractCausalRelations('Pressure causes volume change.');
    assert.ok(rels[0].cause.length > 0);
    assert.ok(rels[0].effect.length > 0);
  });
});

// ---------------------------------------------------------------------------
// STOPWORDS tests
// ---------------------------------------------------------------------------

describe('STOPWORDS', () => {
  test('is a Set', () => {
    assert.ok(STOPWORDS instanceof Set);
  });

  test('contains common English stopwords', () => {
    assert.ok(STOPWORDS.has('the'));
    assert.ok(STOPWORDS.has('and'));
    assert.ok(STOPWORDS.has('is'));
    assert.ok(STOPWORDS.has('of'));
    assert.ok(STOPWORDS.has('to'));
  });

  test('does not contain content words', () => {
    assert.ok(!STOPWORDS.has('photosynthesis'));
    assert.ok(!STOPWORDS.has('mitochondria'));
    assert.ok(!STOPWORDS.has('quantum'));
  });

  test('has reasonable size', () => {
    assert.ok(STOPWORDS.size > 50);
    assert.ok(STOPWORDS.size < 500);
  });
});
