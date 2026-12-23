/**
 * StudyLens AI - Client-Side NLP Engine
 * Pure deterministic JavaScript. Zero external dependencies.
 * TF-IDF + TextRank extractive summarizer, plural-aware concept merging,
 * concept graph builder, definition, fact and cause-effect extraction.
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

    const outWeight = new Map();
    for (const [node, outEdges] of graph) {
      let sum = 0;
      for (const w of outEdges.values()) sum += w;
      outWeight.set(node, sum);
    }

    for (let iter = 0; iter < maxIter; iter++) {
      iterations = iter + 1;
      const next = new Map();
      let maxDiff = 0;

      // Dangling nodes (no out-edges) would leak rank mass. Redistribute
      // d * danglingSum / N evenly across all N nodes so the total rank
      // mass is conserved (scores sum to 1) even with isolated nodes.
      let danglingSum = 0;
      for (const node of nodes) {
        if (outWeight.get(node) === 0) danglingSum += scores.get(node) || 0;
      }
      const danglingShare = (damping * danglingSum) / N;

      for (const node of nodes) {
        let rankSum = 0;
        // Co-occurrence edges are symmetric, so a node's own edges list every
        // neighbour that links to it.
        for (const [other, weight] of graph.get(node)) {
          rankSum += (scores.get(other) || 0) * (weight / outWeight.get(other));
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

  // -------------------------------------------------------------------------
  // Stemming and word families
  // -------------------------------------------------------------------------

  // Irregular plurals and words that only look plural.
  const STEM_EXCEPTIONS = new Map([
    ['analyses', 'analysis'], ['hypotheses', 'hypothesis'], ['crises', 'crisis'],
    ['theses', 'thesis'], ['nuclei', 'nucleus'], ['vertices', 'vertex'],
    ['matrices', 'matrix'], ['criteria', 'criterion'], ['phenomena', 'phenomenon'],
    ['mitochondria', 'mitochondrion'], ['bacteria', 'bacterium'],
    ['women', 'woman'], ['men', 'man'], ['children', 'child'],
    ['series', 'series'], ['species', 'species'], ['lens', 'lens'],
    ['gases', 'gas'], ['viruses', 'virus'], ['axes', 'axis'],
    ['chaos', 'chaos'], ['cosmos', 'cosmos'], ['always', 'always'],
  ]);

  // Plural normalizer: folds "molecules" into "molecule" and "velocities"
  // into "velocity", and leaves "glycolysis", "loss", "bias", "physics" alone.
  function stem(word) {
    const w = String(word).toLowerCase();
    if (STEM_EXCEPTIONS.has(w)) return STEM_EXCEPTIONS.get(w);
    if (w.length <= 3 || !w.endsWith('s')) return w;
    if (/(?:ss|us|is|ics)$/.test(w)) return w;
    if (/as$/.test(w) && !/eas$/.test(w)) return w;
    if (/ies$/.test(w) && w.length > 4) return w.slice(0, -3) + 'y';
    if (/(?:sses|shes|ches|xes|zzes)$/.test(w)) return w.slice(0, -2);
    return w.slice(0, -1);
  }

  // Space-separated stems of every word in a phrase, e.g.
  // "Neural Networks" and "neural network" share one key.
  function conceptKey(phrase) {
    return (String(phrase).match(/[A-Za-z0-9]+/g) || []).map(stem).join(' ');
  }

  // True when two words are inflections or close derivations of each other
  // ("nationalism" / "nationalist"). Used to keep answers out of prompts.
  function sameFamily(a, b) {
    const x = stem(a);
    const y = stem(b);
    if (x === y) return true;
    const min = Math.min(x.length, y.length);
    let n = 0;
    while (n < min && x[n] === y[n]) n++;
    return n >= 5 && n / min >= 0.75;
  }

  // Finds every occurrence of a phrase (any inflection) in a sentence.
  function findPhrase(sentence, phrase) {
    const key = conceptKey(phrase).split(' ').filter(Boolean);
    if (key.length === 0) return [];
    const words = [...sentence.matchAll(/[A-Za-z0-9]+/g)];
    const hits = [];
    for (let i = 0; i + key.length <= words.length; i++) {
      let ok = true;
      for (let j = 0; j < key.length && ok; j++) {
        if (stem(words[i + j][0]) !== key[j]) ok = false;
        if (j > 0) {
          const prev = words[i + j - 1];
          if (!/^[ -]$/.test(sentence.slice(prev.index + prev[0].length, words[i + j].index))) ok = false;
        }
      }
      if (!ok) continue;
      const last = words[i + key.length - 1];
      hits.push({ start: words[i].index, end: last.index + last[0].length });
      i += key.length - 1;
    }
    return hits;
  }

  // -------------------------------------------------------------------------
  // Concept extraction
  // -------------------------------------------------------------------------

  // Frequent words that carry no concept of their own. Kept separate from
  // STOPWORDS so tokenize() and the TF-IDF vectors are unaffected.
  // Common expository verbs. A fixed list keeps the splitter predictable
  // without a part-of-speech tagger.
  const FACT_VERBS = ('is are was were occurs occur takes take uses use used produces produce produced yields yield ' +
    'releases release released transfers transfer serves serve breaks break converts convert absorbs absorb fixes ' +
    'drives drive consists consist applies apply computes compute updates update controls control maintains maintain ' +
    'overcome overcomes combat combats combines combine follows follow remains remain changes change depends depend ' +
    'relates relate states allows allow describes describe refers refer means divided connected linked intensified ' +
    'brought fostered destabilized threatened organized blamed mobilized invaded developed expanded created caused ' +
    'began became becomes become add adds makes make made forms form formed contains contain carries carry stores ' +
    'store regulates regulate protects protect increases increase decreases decrease reduces reduce prevents ' +
    'prevent requires require causes explains explain shows show measures measure represents represent established ' +
    'introduced defeated signed passed led leads helps help provides provide supports support determines determine ' +
    'appears appear sits sit lies lie exists exist sees see seems seem finds find gives give gave tells tell told ' +
    'kills kill killed wrote writes write orders order fears fear persuades persuade falls fall grows grow runs run ' +
    'works work sets set buys buy sells sell destroys destroy builds build sinks sink sends send records record ' +
    'pulls pull pushes push slides slide happens happen arises arise encourages encourage discourages discourage ' +
    'warns warn wins win won rises rise floats float collides collide joins join haunts haunt borrows borrow ' +
    'measures delays delay locks lock tracks track ' +
    'detects detect summarize summarizes squashes mitigates travels travel flows flow moves move includes include escalated').split(' ').join('|');

  // Verb forms that are just as often nouns, so they may still be concepts.
  const VERB_OR_NOUN = /^(?:state|form|measure|force|flow|lead|store|control|update|yield|support|decrease|increase|order|fear|fall|run|work|record|delay|rise|win)s?$/;
  const FACT_VERB = new RegExp('^(?:' + FACT_VERBS + ')$');

  const CONCEPT_NOISE = new Set([
    'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'zero',
    'first', 'second', 'third', 'many', 'multiple', 'several', 'various',
    'plus', 'time', 'due', 'per', 'within', 'without', 'toward', 'towards',
    'across', 'near', 'among', 'upon', 'though', 'although', 'however',
    'therefore', 'thus', 'since', 'whether', 'either', 'neither', 'every',
    'another', 'less', 'least', 'far', 'even', 'much', 'well', 'often',
    'usually', 'always', 'never', 'might', 'must', 'shall', 'called',
    'occur', 'began', 'begin', 'become', 'became', 'yield', 'equal', 'take',
    'make', 'making', 'made', 'use', 'used', 'using', 'include', 'including',
    'require', 'allow', 'apply', 'move', 'cause',
    'common', 'main', 'primary', 'final', 'actual', 'closer', 'major',
    'large', 'largest', 'small', 'simple', 'simplest', 'complex', 'different',
    'like', 'considering', 'branch', 'landing', 'degree', 'essential', 'otherwise',
    'regardless', 'continue', 'default', 'build', 'term', 'negative', 'positive', 'absence', 'front',
    'creating', 'powering', 'underlying', 'backward', 'mitigate', 'compare', 'instead', 'rather', 'together', 'example', 'result',
    'produce', 'convert', 'learn', 'relate', 'depend', 'state', 'combat',
    'january', 'february', 'march', 'april', 'june', 'july', 'august',
    'september', 'october', 'november', 'december', 'initial', 'high', 'low',
    'respect', 'complete', 'cost', 'turn', 'elaborate', 'general', 'change',
  ]);

  function isNoise(word) {
    const w = word.toLowerCase();
    // Past-tense verbs ('declared') and adverbs ('rapidly') are not concepts;
    // 'speed' and 'family' are.
    return CONCEPT_NOISE.has(w) || CONCEPT_NOISE.has(stem(w)) || /[^e]ed$/.test(w) ||
      (/ly$/.test(w) && !/^(?:family|assembly|supply|anomaly|monopoly|butterfly|ally|italy|sicily|july|fly|belly|jelly|bully|lily)$/.test(w)) ||
      (FACT_VERB.test(w) && !VERB_OR_NOUN.test(w));
  }

  function sentenceWords(sentence) {
    return [...sentence.matchAll(/[A-Za-z0-9]+/g)]
      .map((m, i) => ({ raw: m[0], start: m.index, end: m.index + m[0].length, first: i === 0 }))
      .filter((w) => {
        const lower = w.raw.toLowerCase();
        return lower.length >= 3 && !STOPWORDS.has(lower) && !/^\d+$/.test(lower);
      });
  }

  function capitalizeFirst(s) {
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  /**
   * Turns text into merged concept units. Inflections share one stem key, and
   * word pairs that nearly always travel together ("Krebs cycle",
   * "Austria-Hungary", "neural network") are joined into one concept.
   */
  function analyzeConcepts(text) {
    const sentences = splitSentences(text);
    const words = sentences.map(sentenceWords);

    const freq = new Map();
    const pairs = new Map();
    const adjacent = (i, a, b) => /^[ -]$/.test(sentences[i].slice(a.end, b.start));
    words.forEach((list, i) => {
      list.forEach((w, j) => {
        const k = stem(w.raw);
        freq.set(k, (freq.get(k) || 0) + 1);
        const nx = list[j + 1];
        if (!nx || !adjacent(i, w, nx)) return;
        if (isNoise(w.raw) || isNoise(nx.raw)) return;
        const pk = k + ' ' + stem(nx.raw);
        pairs.set(pk, (pairs.get(pk) || 0) + 1);
      });
    });
    const phrases = new Set();
    for (const [pk, n] of pairs) {
      const [a, b] = pk.split(' ');
      if (n >= 2 && a !== b && n / Math.min(freq.get(a), freq.get(b)) >= 0.8) phrases.add(pk);
    }

    // How often a concept stands on its own instead of modifying the next word
    // ("deep networks", "mitochondrial membrane").
    const alone = new Map();
    const surfaces = new Map(); // key -> Map(surface -> count)
    const midCase = new Map(); // key -> Map(surface -> count) away from sentence start
    const units = words.map((list, i) => {
      const out = [];
      for (let j = 0; j < list.length; j++) {
        let key = stem(list[j].raw);
        let end = list[j].end;
        const start = list[j].start;
        const first = list[j].first;
        const nx = list[j + 1];
        if (nx && adjacent(i, list[j], nx) && phrases.has(key + ' ' + stem(nx.raw))) {
          key += ' ' + stem(nx.raw);
          end = nx.end;
          j++;
        }
        const raw = sentences[i].slice(start, end);
        for (const m of first ? [surfaces] : [surfaces, midCase]) {
          if (!m.has(key)) m.set(key, new Map());
          m.get(key).set(raw, (m.get(key).get(raw) || 0) + 1);
        }
        const after = list[j + 1];
        const modifies = after && /^[ -]$/.test(sentences[i].slice(end, after.start)) &&
          !FACT_VERB.test(after.raw.toLowerCase()) && !/[^e]ed$/.test(after.raw);
        if (!modifies) alone.set(key, (alone.get(key) || 0) + 1);
        out.push(key);
      }
      return out;
    });

    const best = (counts, fold) => {
      const merged = new Map();
      for (const [raw, n] of counts) {
        const k = fold ? raw.toLowerCase() : raw;
        merged.set(k, (merged.get(k) || 0) + n);
      }
      return [...merged].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length || (a[0] < b[0] ? -1 : 1))[0][0];
    };
    const names = new Map();
    for (const [key, counts] of surfaces) {
      const term = best(counts, true);
      const inText = midCase.get(key);
      const cased = inText && [...inText.keys()].filter((r) => r.toLowerCase() === term);
      // Seen only at the start of a sentence: lower the first word, unless a
      // later capital shows it is a name ("Lady Macbeth", "ATP").
      const opening = [...counts.keys()].find((r) => r.toLowerCase() === term && /[A-Z]/.test(r.slice(1)));
      const surface = cased && cased.length ? best(new Map(cased.map((r) => [r, inText.get(r)])), false) : opening || term;
      const count = [...counts.values()].reduce((a, n) => a + n, 0);
      const share = (alone.get(key) || 0) / count;
      names.set(key, {
        term,
        isModifier: !key.includes(' ') && (share === 0 || (share < 0.5 && ADJECTIVE_LIKE.test(term))),
        surface,
        label: capitalizeFirst(surface),
        variants: [...new Set([...counts.keys()].map((r) => r.toLowerCase()))].sort(),
      });
    }
    return { sentences, units, names };
  }

  function rankConcepts(analysis) {
    const { units, names } = analysis;
    if (units.flat().length === 0) return [];

    const tfidfAgg = new Map();
    for (const vec of computeTfIdf(units).vectors) {
      for (const [key, weight] of vec) tfidfAgg.set(key, (tfidfAgg.get(key) || 0) + weight);
    }
    const trScores = textRank(units).scores;
    const tfidfMax = Math.max(...tfidfAgg.values(), 1e-9);
    const trMax = Math.max(...trScores.values(), 1e-9);

    const combined = [];
    for (const [key, tfidfVal] of tfidfAgg) {
      const { isModifier, ...name } = names.get(key);
      if (isModifier || key.split(' ').every(isNoise)) continue;
      const trVal = trScores.get(key) || 0;
      const score = 0.5 * (tfidfVal / tfidfMax) + 0.5 * (trVal / trMax);
      combined.push({ ...name, key, score, tfidf: tfidfVal, textrank: trVal });
    }
    combined.sort((a, b) => b.score - a.score || (a.term < b.term ? -1 : 1));
    return combined;
  }

  function extractKeyTerms(text, topK) {
    return rankConcepts(analyzeConcepts(text)).slice(0, topK || 10);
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
    const analysis = analyzeConcepts(text);
    const keyTerms = rankConcepts(analysis).slice(0, maxNodes);
    const termByKey = new Map(keyTerms.map((k) => [k.key, k.term]));

    const edgeMap = new Map();
    for (const keys of analysis.units) {
      const unique = [...new Set(keys)].filter((k) => termByKey.has(k)).map((k) => termByKey.get(k));
      for (let i = 0; i < unique.length; i++) {
        for (let j = i + 1; j < unique.length; j++) {
          const a = unique[i];
          const b = unique[j];
          const key = a < b ? a + '|||' + b : b + '|||' + a;
          edgeMap.set(key, (edgeMap.get(key) || 0) + 1);
        }
      }
    }

    const nodes = keyTerms.map((k) => ({ id: k.term, label: k.label, score: k.score }));
    const edges = [];
    for (const [key, weight] of edgeMap) {
      const parts = key.split('|||');
      edges.push({ source: parts[0], target: parts[1], weight });
    }
    edges.sort((x, y) => y.weight - x.weight);

    return { nodes, edges };
  }

  // -------------------------------------------------------------------------
  // Definitions and subject-predicate facts
  // -------------------------------------------------------------------------

  // Words that cannot open a definable term: pronouns, determiners that point
  // back at an earlier sentence, conjunctions and prepositions.
  const NON_TERM_OPENERS = new Set(('the a an this these that those it its they their he she his her we our you your i ' +
    'such each every some any all most many few several both one another other there here what when where who ' +
    'why how because since as if while although though however therefore thus in on at by for from with within ' +
    'without during after before once until unless under over of to and or but not no yet so then also').split(' '));
  const NON_TERM_INNER = /\b(?:and|or|but|that|which|who|does|do|did|not|can|could|will|would|may|might|should|must|has|have|had|it|they|often|usually|always|also|never)\b/i;
  const SUPERLATIVE = /^(?:(?!forest|harvest|interest|west|test|rest|nest|crest|chest|protest|request|conquest|quest)[a-z]+est|most|first|second|third|last|only|main|best|final|common)$/i;
  // Subjects that only mean something next to the previous sentence.
  const GENERIC_SUBJECT = /^(?:process|method|system|model|approach|result|example|idea|concept|theory|passage|text|author|former|latter)$/i;

  function cleanTerm(raw) {
    const term = raw.trim().replace(/^(?:a|an|the)\s+/i, '');
    const words = term.split(/\s+/);
    if (term.length < 2 || words.length > 5) return null;
    if (!/^[A-Za-z0-9][A-Za-z0-9 ()'+-]*$/.test(term)) return null;
    if (NON_TERM_OPENERS.has(words[0].toLowerCase()) || NON_TERM_INNER.test(term)) return null;
    if (SUPERLATIVE.test(words[0]) || GENERIC_SUBJECT.test(term)) return null;
    return term;
  }

  // Splits "Subject [, aside,] verb rest." at the first matching verb.
  function splitAtVerb(sentence, verbPattern) {
    const s = sentence.replace(/[.!?]+$/, '');
    const m = s.match(new RegExp('^([^,;:]{2,60}?)(?:,[^,;:]{2,50},)?(?:\\s+(?:often|usually|also|always|then))?(?<!\\b(?:[Tt]he|[Aa]n?))\\s+(' + verbPattern + ')\\s+(.+)$'));
    if (!m) return null;
    const term = cleanTerm(m[1]);
    return term ? { term, verb: m[2], rest: m[3].trim() } : null;
  }

  const ADJECTIVE_LIKE = /(?:ed|en|ing|ly|ful|able|ible|al|ive|ous|ic|less|ent|ant)$/i;

  function extractDefinitions(text) {
    const defs = [];
    for (const s of splitSentences(text)) {
      const hit = splitAtVerb(s, 'is|are|refers to|refer to|means|mean|describes|describe|denotes|denote');
      if (!hit) continue;
      if (/^(?:is|are)$/.test(hit.verb)) {
        // "X is converted to..." and "X is remarkable" state facts, they do
        // not define X. A definition continues with a noun phrase.
        const nounPhrase = /^(?:a|an|the|any|one)\s/i.test(hit.rest);
        const bareNoun = hit.rest.match(/^([a-z-]+)\s+(?:of|under|that|which|where|in which)\s/i);
        if (!nounPhrase && !(bareNoun && !ADJECTIVE_LIKE.test(bareNoun[1]))) continue;
      }
      defs.push({ term: hit.term, definition: s, body: hit.rest, verb: hit.verb });
    }
    return defs;
  }

  /** Subject-predicate facts such as "Gradient descent" / "updates each weight...". */
  function extractFacts(text) {
    const facts = [];
    splitSentences(text).forEach((s, index) => {
      const hit = splitAtVerb(s, FACT_VERBS);
      if (!hit || hit.rest.split(/\s+/).length < 3) return;
      facts.push({ subject: hit.term, predicate: hit.verb + ' ' + hit.rest, sentence: s, index });
    });
    return facts;
  }

  // -------------------------------------------------------------------------
  // Causal relations
  // -------------------------------------------------------------------------

  const NOUN_CUE_BEFORE = /(?:^|\s)(?:the|a|an|its|their|his|her|these|those|this|such|many|several|some|all|no|main|major|root|key|underlying|long-term|short-term|immediate|other|possible|common|breakthrough|good|poor|new|final|test|early)$/i;
  const DETERMINER_PLUS_ADJECTIVE = /\b(?:the|its|their|these|those|many|several|some)\s+\S*(?:ing|al|ive|ous|ic|ary|-\w+)$/i;
  const NOT_AN_OBJECT = /^(?:of|for|with|from|by|to|on|at|as|and|or|that|which|is|are|was|were|has|have|had|can|may|include|includes|\w+ed)\b/i;

  // "causes" and "results in" are verbs only when a plain subject comes
  // before them and an object after them.
  function isVerbUse(before, after, connective) {
    if (NOUN_CUE_BEFORE.test(before) || DETERMINER_PLUS_ADJECTIVE.test(before)) return false;
    if (/^causes?$/.test(connective) && NOT_AN_OBJECT.test(after)) return false;
    const inner = before.split(/\s+/).slice(1).join(' ');
    return !/\b(?:is|are|was|were|has|have|had|can|will|did|does|\w+ed)\b/i.test(inner);
  }

  function tidyClause(s) {
    return s.trim().replace(/^[,;:\s]+/, '').replace(/[,;:.!?\s]+$/, '').replace(/(?:[,;]?\s+(?:and|but))?(?:\s+(?:can|could|may|might|will|would|also|often))*$/i, '')
      .replace(/[,;]?\s+(?:and|but)$/i, '').trim();
  }

  // Keeps only the clause next to the connective: "A yields 36, though B is
  // 30 due to C" relates C to B, not to A.
  function lastClause(s) {
    const parts = s.split(/;\s+|,\s+(?:though|although|but|while|whereas|and)\s+/i);
    return tidyClause(parts[parts.length - 1]);
  }

  function relate(sentence) {
    const s = sentence.replace(/[.!?]+$/, '');
    let m;
    // Cause first: "Because Y, X"
    if ((m = s.match(/^(Because of|Because|Due to|As a result of|Owing to)\s+([^,]+),\s+(.+)$/i))) {
      return { cause: m[2], effect: m[3], connective: m[1].toLowerCase(), kind: 'clause' };
    }
    // Effect first: "X because Y"
    if ((m = s.match(/^(.+?),?\s+(because of|because|as a result of|owing to)\s+(.+)$/i))) {
      return { cause: m[3], effect: lastClause(m[1]), connective: m[2].toLowerCase(), kind: 'clause' };
    }
    if ((m = s.match(/^(.+?),?\s+due to\s+(.+)$/i))) {
      const effect = lastClause(m[1]);
      const hasCopula = /\s(?:is|are|was|were)$/i.test(effect);
      // "The acceleration due to gravity is 9.8" names one thing; it does
      // not say that something happened.
      const namesOneThing = /\b(?:is|are|was|were|has|have)\b/i.test(m[2]) || effect.split(/\s+/).length < 3;
      if (!hasCopula && namesOneThing) return null;
      return { cause: m[2], effect: effect.replace(/\s+(?:is|are|was|were)$/i, ''), connective: 'due to', kind: 'clause' };
    }
    // Cause first, connective in the middle: "Y, therefore X"
    if ((m = s.match(/^(.+?)[,;]?\s+(?:and\s+)?(therefore|thus|consequently|hence|as a result),?\s+(.+)$/i))) {
      return { cause: m[1], effect: m[3], connective: m[2].toLowerCase(), kind: 'clause' };
    }
    // Participles: "Y, creating X"
    if ((m = s.match(/^(.+),\s+(leading to|resulting in|causing|creating|prompting|triggering|making)\s+(?!it\b|them\b)(.+)$/i))) {
      return { cause: m[1], effect: m[3], connective: m[2].toLowerCase(), kind: 'participle' };
    }
    // Causal verbs: "Y leads to X"
    if ((m = s.match(/^(.+?)\s+(leads to|lead to|led to)\s+(.+)$/i))) {
      return { cause: lastClause(m[1]), effect: m[3], connective: m[2].toLowerCase(), kind: 'verb' };
    }
    if ((m = s.match(/^(.+?)\s+(causes|caused|results in|resulted in)\s+(.+)$/i))) {
      if (!isVerbUse(m[1], m[3], m[2].toLowerCase())) return null;
      return { cause: lastClause(m[1]), effect: m[3], connective: m[2].toLowerCase(), kind: 'verb' };
    }
    return null;
  }

  function extractCausalRelations(text) {
    const relations = [];
    splitSentences(text).forEach((sentence, index) => {
      const r = relate(sentence);
      if (!r) return;
      const cause = tidyClause(r.cause);
      const effect = tidyClause(r.effect);
      if (cause.length > 3 && effect.length > 3) relations.push({ ...r, cause, effect, sentence, index });
    });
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
    extractFacts,
    analyzeConcepts,
    rankConcepts,
    stem,
    conceptKey,
    sameFamily,
    findPhrase,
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
