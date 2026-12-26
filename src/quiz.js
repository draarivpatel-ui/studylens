/**
 * StudyLens AI - Quiz & Flashcard Generator
 * Automatic cloze flashcards + Bloom's Taxonomy questions.
 * Wrong options are ranked by the on-device distractor model, with cosine
 * similarity over TF-IDF term vectors as the fallback for short texts.
 * Every question passes checkQuestion() before it is returned.
 * Works in Node.js and browser.
 */

(function (global) {
  'use strict';

  // Resolve NLP dependency: Node require or browser global
  let NLP;
  let ML;
  if (typeof module !== 'undefined' && module.exports) {
    NLP = require('./nlp.js');
    ML = require('./ml-classifier.js');
  } else {
    NLP = global.StudyLens.nlp;
    ML = global.StudyLens.ml;
  }

  const {
    tokenize,
    splitSentences,
    computeTfIdf,
    cosineSimilarity,
    extractKeyTerms,
    normalizeVector,
    extractDefinitions,
    extractCausalRelations,
    extractFacts,
    conceptKey,
    sameFamily,
    findPhrase,
  } = NLP;

  const BLANK = '_____';

  // -------------------------------------------------------------------------
  // Hiding answers
  // -------------------------------------------------------------------------

  function replaceSingleExact(sentence, phrase, replacement) {
    const hits = findPhrase(sentence, phrase);
    if (hits.length !== 1) return null;
    const hit = hits[0];
    const surface = sentence.slice(hit.start, hit.end);
    if (surface.toLowerCase() !== String(phrase).toLowerCase()) return null;
    return sentence.slice(0, hit.start) + replacement + sentence.slice(hit.end);
  }

  // "World _____ I" is a name with a hole in it, not a question.
  function insideName(sentence, phrase) {
    return findPhrase(sentence, phrase).some((hit) => {
      if (!/^[A-Z]/.test(sentence.slice(hit.start, hit.end))) return false;
      const before = sentence.slice(0, hit.start).match(/([A-Z][A-Za-z]*) $/);
      const after = sentence.slice(hit.end).match(/^ ([A-Z][A-Za-z]*)/);
      return (before && tokenize(before[1]).length > 0) || after !== null;
    });
  }

  /**
   * Blanks a single exact surface occurrence of a term. Returns null when the
   * term appears more than once, only appears as a different inflection, would
   * still leak, or leaves too little context.
   */
  function makeCloze(sentence, term) {
    if (insideName(sentence, term)) return null;
    const replaced = replaceSingleExact(sentence, term, BLANK);
    if (replaced === null) return null;
    const front = replaced.replace(/\b([Aa])n? _____/g, '$1(n) _____');
    if ((front.match(/_____/g) || []).length !== 1 || answerLeaks(term, front)) return null;
    if (tokenize(front.replace(/_/g, ' ')).length < 2) return null;
    return front;
  }

  const plain = (s) => ' ' + (String(s).toLowerCase().match(/[a-z0-9]+/g) || []).join(' ') + ' ';

  /**
   * True when a prompt gives its answer away. Short answers (a term) may not
   * share any word family with the prompt. Longer answers (a clause) may share
   * a topic word, but not most of their content words.
   */
  function answerLeaks(answer, prompt) {
    if (plain(prompt).includes(plain(answer))) return true;
    const words = tokenize(answer);
    if (words.length === 0) return false;
    const promptWords = tokenize(prompt);
    const shared = words.filter((w) => promptWords.some((p) => sameFamily(w, p))).length;
    return words.length <= 3 ? shared > 0 : shared / words.length >= 0.6;
  }

  function extractSourceSentence(q) {
    if (typeof q.source === 'string' && q.source.length > 0) return q.source;
    if (typeof q.explanation === 'string') {
      const m = q.explanation.match(/^From the passage: "(.+)"$/);
      if (m) return m[1];
    }
    return null;
  }

  /** Lists everything wrong with a question. An empty list means it may be shown. */
  function checkQuestion(q) {
    const problems = [];
    const shown = q.question + ' ' + (q.prompt || '');
    const blanks = (shown.match(/_____/g) || []).length;
    if (blanks > 1) problems.push('has more than one blank');
    if (blanks === 1) {
      const source = extractSourceSentence(q);
      if (source) {
        const hits = findPhrase(source, q.answer);
        if (hits.length !== 1 || source.slice(hits[0].start, hits[0].end).toLowerCase() !== String(q.answer).toLowerCase()) {
          problems.push('blanked surface form does not match answer');
        }
      }
    }
    if (q.options.length !== 4) problems.push('needs 4 options, has ' + q.options.length);
    if (new Set(q.options.map((o) => conceptKey(o))).size !== q.options.length) problems.push('repeated option');
    if (q.options.filter((o) => o === q.answer).length !== 1) problems.push('answer must appear exactly once in the options');
    if (answerLeaks(q.answer, shown)) problems.push('prompt gives away the answer');
    return problems;
  }

  // -------------------------------------------------------------------------
  // Cloze flashcard generation
  // -------------------------------------------------------------------------

  /**
   * One card per sentence first, spread evenly from the first sentence to the
   * last. Only when every sentence has a card does a sentence get a second one.
   */
  function generateClozeCards(text, maxCards) {
    maxCards = maxCards || 20;
    const concepts = extractKeyTerms(text, 60);
    const sentences = splitSentences(text);

    // Possible cards per sentence, best concept first.
    const pools = sentences.map((sentence, index) =>
      concepts
        .map((c) => ({ c, front: makeCloze(sentence, c.term) }))
        .filter((x) => x.front !== null)
        .map(({ c, front }) => ({
          id: c.term + '::' + index,
          front,
          back: c.label,
          tags: ['cloze', c.term.replace(/\s+/g, '-')],
          term: c.term,
          sentence,
          index,
        }))
    );

    const used = new Map();
    const chosen = [];
    while (chosen.length < maxCards) {
      const open = pools.filter((p) => p.length > 0);
      if (open.length === 0) break;
      const want = Math.min(maxCards - chosen.length, open.length);
      for (let k = 0; k < want; k++) {
        const at = want === 1 ? 0 : Math.round((k * (open.length - 1)) / (want - 1));
        const pool = open[at];
        // Prefer the concept with the fewest cards so far; the pool is already
        // in rank order, so the first minimum is also the most important one.
        const fewest = Math.min(...pool.map((x) => used.get(x.term) || 0));
        const pick = pool.findIndex((x) => (used.get(x.term) || 0) === fewest);
        const [card] = pool.splice(pick, 1);
        used.set(card.term, fewest + 1);
        chosen.push(card);
      }
    }
    return chosen.sort((a, b) => a.index - b.index || (a.term < b.term ? -1 : 1));
  }

  // -------------------------------------------------------------------------
  // Term vectors for distractor selection
  // -------------------------------------------------------------------------

  function buildTermVectors(text, terms) {
    const sentences = splitSentences(text);
    const sentenceTokens = sentences.map((s) => tokenize(s));
    const sentenceKeys = sentenceTokens.map((tokens) => new Set(tokens.map((t) => conceptKey(t))));
    const tfidfResult = computeTfIdf(sentenceTokens);
    const vectors = tfidfResult.vectors;

    const termVectors = new Map();
    for (const term of terms) {
      const contextVec = new Map();
      const parts = conceptKey(term).split(' ');
      let count = 0;
      for (let i = 0; i < sentences.length; i++) {
        if (parts.every((p) => sentenceKeys[i].has(p))) {
          count++;
          for (const [k, v] of vectors[i]) {
            contextVec.set(k, (contextVec.get(k) || 0) + v);
          }
        }
      }
      if (count > 0) {
        for (const [k, v] of contextVec) contextVec.set(k, v / count);
      }
      termVectors.set(term, normalizeVector(contextVec));
    }
    return termVectors;
  }

  function selectDistractors(targetTerm, candidateTerms, termVectors, k) {
    k = k || 3;
    const targetVec = termVectors.get(targetTerm);
    if (!targetVec) return [];

    const scored = [];
    for (const candidate of candidateTerms) {
      if (candidate === targetTerm) continue;
      const candVec = termVectors.get(candidate);
      if (!candVec) continue;
      const sim = cosineSimilarity(targetVec, candVec);
      scored.push({ term: candidate, similarity: sim });
    }

    scored.sort((a, b) => b.similarity - a.similarity || a.term.localeCompare(b.term));
    return scored.slice(0, k);
  }

  // -------------------------------------------------------------------------
  // Bloom's Taxonomy quiz generation
  // -------------------------------------------------------------------------

  /**
   * Builds a quiz with four levels. A question that cannot meet the rules in
   * checkQuestion() is dropped, so a very short text gives fewer questions
   * rather than broken ones.
   */
  function generateBloomQuiz(text, opts) {
    opts = opts || {};
    const perLevel = opts.perLevel !== undefined ? opts.perLevel : 3;
    const sentences = splitSentences(text);
    const concepts = extractKeyTerms(text, 30);
    const model = opts.model || ML.trainDistractorModel(text, concepts);
    const definitions = extractDefinitions(text);
    const facts = extractFacts(text);
    const causal = extractCausalRelations(text);

    const quiz = { recall: [], comprehension: [], application: [], errorSpotting: [] };
    const usedPrompts = new Set();
    const usedSentences = new Set();

    // Phrases such as "Gradient descent" compete with other phrases; single
    // key terms fill in when there are too few.
    const phrasePool = uniqueByKey([...definitions.map((d) => d.term), ...facts.map((f) => f.subject)].map(capitalize));
    const termPool = concepts.map((c) => c.label);
    const rankOf = (phrase) => {
      const i = concepts.findIndex((c) => findPhrase(phrase, c.term).length > 0);
      return i === -1 ? concepts.length : i;
    };

    let vectors = null;
    function plausibility(candidate, hidden, sentenceIndex) {
      if (model.trained) return model.plausibility(candidate, hidden, sentenceIndex);
      if (!vectors) vectors = buildTermVectors(text, uniqueByKey([...phrasePool, ...termPool]));
      const a = vectors.get(candidate);
      const b = vectors.get(hidden) || vectors.get(capitalize(hidden));
      return a && b ? cosineSimilarity(a, b) : 0;
    }

    // The most believable wrong terms: not the answer or a relative of it, and
    // not already visible in the prompt.
    function wrongTerms(answer, sentenceIndex, shown, pools, count) {
      const out = [];
      for (const pool of pools) {
        const ranked = uniqueByKey(pool)
          .filter((t) => !related(t, answer) && !answerLeaks(t, shown) && !out.some((o) => related(o.term, t)))
          .map((t) => ({ term: t, score: plausibility(t, answer, sentenceIndex) }))
          .sort((a, b) => b.score - a.score || (a.term < b.term ? -1 : 1));
        for (const cand of ranked) {
          if (out.length === count) return out;
          if (!out.some((o) => related(o.term, cand.term))) out.push(cand);
        }
      }
      return out;
    }

    function add(level, bloomLevel, q) {
      if (quiz[level].length >= perLevel) return false;
      const wrong = q.distractors;
      const question = {
        level,
        bloomLevel,
        question: q.question,
        prompt: q.prompt || '',
        answer: q.answer,
        distractors: wrong,
        options: shuffleDeterministic([q.answer, ...wrong], q.question + q.prompt + q.answer),
        explanation: 'From the passage: "' + q.source + '"',
        sentenceIndex: q.sentenceIndex,
        plausibility: q.plausibility !== undefined ? q.plausibility : null,
        ...q.extra,
      };
      const id = plain(question.question + ' ' + question.prompt);
      if (usedPrompts.has(id) || checkQuestion(question).length > 0) return false;
      usedPrompts.add(id);
      usedSentences.add(q.sentenceIndex);
      quiz[level].push(question);
      return true;
    }

    function addTermQuestion(level, bloomLevel, q, pools) {
      const wrong = wrongTerms(q.answer, q.sentenceIndex, q.question + ' ' + q.prompt, pools, 3);
      const mean = wrong.reduce((a, w) => a + w.score, 0) / Math.max(1, wrong.length);
      return add(level, bloomLevel, {
        ...q,
        distractors: wrong.map((w) => w.term),
        plausibility: model.trained ? mean : null,
      });
    }

    // --- Recall: definition to term, then fill in the blank ---
    const answered = new Set();
    for (const d of definitions) {
      const done = addTermQuestion('recall', 1, {
        question: 'Which term matches this definition?',
        prompt: capitalize(shorten(d.body, 160)),
        answer: capitalize(d.term),
        source: d.definition,
        sentenceIndex: sentences.indexOf(d.definition),
      }, [phrasePool, termPool]);
      if (done) answered.add(conceptKey(d.term));
    }
    for (const c of concepts) {
      if (quiz.recall.length >= perLevel) break;
      if (answered.has(c.key)) continue;
      for (let i = 0; i < sentences.length; i++) {
        if (usedSentences.has(i)) continue;
        const front = makeCloze(sentences[i], c.term);
        if (front === null) continue;
        if (addTermQuestion('recall', 1, {
          question: 'Which term completes this sentence?',
          prompt: front,
          answer: c.label,
          source: sentences[i],
          sentenceIndex: i,
        }, [termPool])) break;
      }
    }

    // --- Comprehension: concept to description ---
    const factsByRank = facts
      .map((f) => ({ ...f, rank: rankOf(f.subject) }))
      .sort((a, b) => (usedSentences.has(a.index) - usedSentences.has(b.index)) || a.rank - b.rank || a.index - b.index);
    const describedSubjects = new Set();
    for (const f of factsByRank) {
      if (quiz.comprehension.length >= perLevel) break;
      const key = conceptKey(f.subject);
      // An option that names the subject would stand out from the others.
      if (describedSubjects.has(key) || findPhrase(f.predicate, f.subject).length > 0) continue;
      const plural = isPluralVerb(f.predicate.split(' ')[0]);
      const wrong = facts
        .filter((o) => !related(o.subject, f.subject) && findPhrase(o.predicate, f.subject).length === 0)
        .map((o) => ({ text: capitalize(shorten(matchNumber(o.predicate, plural), 120)), score: plausibility(f.subject, o.subject, o.index) }))
        .sort((a, b) => b.score - a.score || (a.text < b.text ? -1 : 1))
        .slice(0, 3);
      const done = add('comprehension', 2, {
        question: 'Which description of "' + capitalize(f.subject) + '" matches the passage?',
        prompt: '',
        answer: capitalize(shorten(f.predicate, 120)),
        distractors: wrong.map((w) => w.text),
        source: f.sentence,
        sentenceIndex: f.index,
        plausibility: model.trained && wrong.length ? wrong.reduce((a, w) => a + w.score, 0) / wrong.length : null,
      });
      if (done) describedSubjects.add(key);
    }
    addBlankQuestions('comprehension', 2, 'Which concept is this statement about?');

    // Fills a level from sentences no other question has used.
    function addBlankQuestions(level, bloomLevel, question) {
      for (const c of concepts) {
        if (quiz[level].length >= perLevel) return;
        const i = sentences.findIndex((s, k) => !usedSentences.has(k) && makeCloze(s, c.term) !== null);
        if (i === -1) continue;
        addTermQuestion(level, bloomLevel, {
          question,
          prompt: makeCloze(sentences[i], c.term),
          answer: c.label,
          source: sentences[i],
          sentenceIndex: i,
        }, [termPool]);
      }
    }

    // --- Application: work from a cause to its result, or back to its cause ---
    for (const rel of causal) {
      if (rel.kind === 'participle') continue; // the effect is a fragment there
      addCausalQuestion(rel);
    }
    function addCausalQuestion(rel) {
      const pronoun = rel.cause.match(/^(it|they)\s/i);
      const nounCause = /^(?:due to|because of|as a result of|owing to)$/.test(rel.connective);
      const base = { source: rel.sentence, sentenceIndex: rel.index, extra: { connective: rel.connective } };
      if (nounCause) {
        return addTermQuestion('application', 3, {
          ...base,
          question: 'Which factor explains this outcome?',
          prompt: capitalize(rel.effect),
          answer: capitalize(rel.cause),
        }, [phrasePool, termPool]);
      }
      if (rel.kind === 'verb') {
        return addTermQuestion('application', 3, {
          ...base,
          question: 'What does the passage say this leads to?',
          prompt: capitalize(rel.cause),
          answer: capitalize(shorten(rel.effect, 120)),
        }, [phrasePool, termPool]);
      }
      // "because it only relies on..." cannot stand alone as a prompt, so ask
      // for the reason instead and give every option the same pronoun.
      const others = facts.filter((f) => f.index !== rel.index);
      const statements = pronoun
        ? others.map((f) => ({ text: capitalize(pronoun[1].toLowerCase()) + ' ' + matchNumber(f.predicate, /they/i.test(pronoun[1])), index: f.index }))
        : [
          ...causal.filter((o) => o.index !== rel.index && o.kind === 'clause' && !/^(?:it|they)\s/i.test(o.effect))
            .map((o) => ({ text: capitalize(o.effect), index: o.index })),
          ...others.map((f) => ({ text: sentences[f.index].replace(/[.!?]+$/, ''), index: f.index })),
        ];
      const prompt = capitalize(pronoun ? rel.effect : rel.cause);
      const answer = capitalize(shorten(pronoun ? rel.cause : rel.effect, 120));
      const topic = normalizeVector(new Map(tokenize(rel.sentence).map((t) => [t, 1])));
      const taken = new Set([rel.index]);
      const wrong = statements
        .map((x) => ({ ...x, text: shorten(x.text, 120), score: cosineSimilarity(topic, normalizeVector(new Map(tokenize(x.text).map((t) => [t, 1])))) }))
        .filter((x) => !answerLeaks(x.text, prompt) && !answerLeaks(x.text, answer))
        .sort((a, b) => b.score - a.score || (a.text < b.text ? -1 : 1))
        .filter((x) => !taken.has(x.index) && taken.add(x.index))
        .slice(0, 3)
        .map((x) => x.text);
      return add('application', 3, {
        ...base,
        question: pronoun ? 'What reason does the passage give for this?' : 'The passage links this cause to one result. Which result?',
        prompt,
        answer,
        distractors: wrong,
      });
    }
    // Then: pick the right concept for a job.
    const appliedSubjects = new Set();
    for (const f of factsByRank) {
      if (quiz.application.length >= perLevel) break;
      if (usedSentences.has(f.index) || /^(?:is|are|was|were)\s/.test(f.predicate)) continue;
      const key = conceptKey(f.subject);
      if (appliedSubjects.has(key)) continue;
      const done = addTermQuestion('application', 3, {
        question: 'You need to name what does this. Which concept fits?',
        prompt: capitalize(shorten(f.predicate, 160)),
        answer: capitalize(f.subject),
        source: f.sentence,
        sentenceIndex: f.index,
      }, [phrasePool, termPool]);
      if (done) appliedSubjects.add(key);
    }
    addBlankQuestions('application', 3, 'Which concept makes this statement true?');

    // --- Error spotting: one term in a real sentence has been swapped ---
    for (const c of concepts) {
      if (quiz.errorSpotting.length >= perLevel) break;
      for (let i = 0; i < sentences.length; i++) {
        if (usedSentences.has(i) || makeCloze(sentences[i], c.term) === null) continue;
        const wrong = wrongTerms(c.label, i, sentences[i], [termPool], 7);
        if (wrong.length < 4) continue;
        // The swapped-in term should read naturally: same number, and a name
        // for a name.
        const surfaceOf = (label) => concepts.find((x) => x.label === label).surface;
        const isName = (s) => /^[A-Z]/.test(s);
        const mismatch = (w) => (ML.isPlural(w.term) !== ML.isPlural(c.term)) + (isName(surfaceOf(w.term)) !== isName(c.surface));
        const swapAt = wrong.reduce((best, w, k) => (mismatch(w) < mismatch(wrong[best]) ? k : best), 0);
        const swap = wrong.splice(swapAt, 1)[0].term;
        wrong.length = 3;
        const surface = surfaceOf(swap);
        const swappedPrompt = replaceSingleExact(sentences[i], c.term, surface);
        if (swappedPrompt === null) continue;
        const done = add('errorSpotting', 4, {
          question: 'One term in this classmate\'s note is wrong. Which term should replace it?',
          prompt: fixArticles(capitalize(swappedPrompt), surface),
          answer: c.label,
          distractors: wrong.map((w) => w.term),
          source: sentences[i],
          sentenceIndex: i,
          plausibility: model.trained ? wrong.reduce((a, w) => a + w.score, 0) / wrong.length : null,
          extra: { correctTerm: c.label, wrongTerm: swap },
        });
        if (done) break;
      }
    }

    return quiz;
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  // Cuts at a word boundary.
  function shorten(s, n) {
    if (s.length <= n) return s;
    return s.slice(0, n - 3).replace(/\s+\S*$/, '').replace(/[,;:]$/, '') + '...';
  }

  // Every option takes the number of the subject, so "is" against "are" is
  // never the clue.
  const PAST = /^(?:\w+ed|was|were|began|became|brought|led|gave|told|wrote|won)$/;

  function isPluralVerb(verb) {
    return verb === 'are' || verb === 'were' || (!PAST.test(verb) && verb !== 'is' && !/[^s]s$/.test(verb));
  }

  function matchNumber(predicate, plural) {
    const [verb] = predicate.split(' ');
    const rest = predicate.slice(verb.length);
    let out = verb;
    if (verb === 'is' || verb === 'are') out = plural ? 'are' : 'is';
    else if (verb === 'was' || verb === 'were') out = plural ? 'were' : 'was';
    else if (!PAST.test(verb) && isPluralVerb(verb) !== plural) {
      if (plural) out = conceptKey(verb);
      else if (/[^aeiou]y$/.test(verb)) out = verb.slice(0, -1) + 'ies';
      else out = verb + (/(?:s|sh|ch|x|z)$/.test(verb) ? 'es' : 's');
    }
    return out + rest;
  }

  function uniqueByKey(phrases) {
    const seen = new Set();
    return phrases.filter((p) => {
      const key = conceptKey(p);
      return key !== '' && !seen.has(key) && seen.add(key);
    });
  }

  // "Neural network" and "Network" would both look right, so they never share
  // a question.
  function related(a, b) {
    const x = conceptKey(a).split(' ');
    const y = conceptKey(b).split(' ');
    return x.some((w) => y.some((v) => sameFamily(w, v)));
  }

  function fixArticles(sentence, term) {
    const article = /^[aeiou]/i.test(term) ? 'an' : 'a';
    const at = sentence.toLowerCase().indexOf(' ' + term.toLowerCase());
    if (at === -1) return sentence;
    return sentence.slice(0, at).replace(/\b([Aa])n?$/, (m, a) => (a === 'A' ? capitalize(article) : article)) + sentence.slice(at);
  }

  function capitalize(s) {
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function shuffleDeterministic(arr, seedStr) {
    const arr2 = [...arr];
    // FNV-1a hash for better seed distribution
    let seed = 2166136261;
    for (let i = 0; i < seedStr.length; i++) {
      seed ^= seedStr.charCodeAt(i);
      seed = Math.imul(seed, 16777619);
    }
    seed = seed >>> 0;
    // Fisher-Yates with LCG
    for (let i = arr2.length - 1; i > 0; i--) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const j = seed % (i + 1);
      const tmp = arr2[i];
      arr2[i] = arr2[j];
      arr2[j] = tmp;
    }
    return arr2;
  }

  const Quiz = {
    generateClozeCards,
    generateBloomQuiz,
    buildTermVectors,
    selectDistractors,
    shuffleDeterministic,
    makeCloze,
    answerLeaks,
    checkQuestion,
    matchNumber,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Quiz;
  } else {
    global.StudyLens = global.StudyLens || {};
    global.StudyLens.quiz = Quiz;
    Object.assign(global.StudyLens, Quiz);
  }
})(typeof window !== 'undefined' ? window : globalThis);
