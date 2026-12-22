/**
 * StudyLens AI - Quiz & Flashcard Generator
 * Automatic cloze flashcards + Bloom's Taxonomy questions.
 * Distractors selected via cosine similarity over TF-IDF term vectors
 * so wrong answers are semantically plausible, not random.
 * Works in Node.js and browser.
 */

(function (global) {
  'use strict';

  // Resolve NLP dependency: Node require or browser global
  let NLP;
  if (typeof module !== 'undefined' && module.exports) {
    NLP = require('./nlp.js');
  } else {
    NLP = global.StudyLens;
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
  } = NLP;

  function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // -------------------------------------------------------------------------
  // Cloze flashcard generation
  // -------------------------------------------------------------------------

  function generateClozeCards(text, maxCards) {
    maxCards = maxCards || 20;
    const keyTerms = extractKeyTerms(text, 30);
    const termSet = new Set(keyTerms.map((k) => k.term));
    const sentences = splitSentences(text);
    const cards = [];
    const seen = new Set();

    for (const sentence of sentences) {
      for (const term of termSet) {
        if (cards.length >= maxCards) break;
        const re = new RegExp('\\b' + escapeRegExp(term) + '\\b', 'i');
        if (re.test(sentence)) {
          const key = term + '::' + sentence;
          if (seen.has(key)) continue;
          seen.add(key);
          const front = sentence.replace(re, '_____');
          cards.push({
            front,
            back: term,
            tags: ['cloze', term],
            term,
            sentence,
          });
        }
      }
      if (cards.length >= maxCards) break;
    }

    return cards;
  }

  // -------------------------------------------------------------------------
  // Term vectors for distractor selection
  // -------------------------------------------------------------------------

  function buildTermVectors(text, terms) {
    const sentences = splitSentences(text);
    const sentenceTokens = sentences.map((s) => tokenize(s));
    const tfidfResult = computeTfIdf(sentenceTokens);
    const vectors = tfidfResult.vectors;

    const termVectors = new Map();
    for (const term of terms) {
      const contextVec = new Map();
      let count = 0;
      for (let i = 0; i < sentences.length; i++) {
        const tokens = sentenceTokens[i];
        if (tokens.includes(term)) {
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

  function generateBloomQuiz(text, opts) {
    opts = opts || {};
    const perLevel = opts.perLevel !== undefined ? opts.perLevel : 3;
    const keyTerms = extractKeyTerms(text, 20);
    const terms = keyTerms.map((k) => k.term);
    const termVectors = buildTermVectors(text, terms);
    const sentences = splitSentences(text);
    const causal = extractCausalRelations(text);

    const quiz = {
      recall: [],
      comprehension: [],
      application: [],
      errorSpotting: [],
    };

    // --- Recall ---
    for (const kt of keyTerms.slice(0, perLevel)) {
      const distractors = selectDistractors(kt.term, terms, termVectors, 3);
      quiz.recall.push({
        level: 'recall',
        bloomLevel: 1,
        question: 'Which term is most central to this passage?',
        prompt: 'Define or identify: ' + kt.term,
        answer: kt.term,
        distractors: distractors.map((d) => d.term),
        options: shuffleDeterministic([kt.term, ...distractors.map((d) => d.term)], kt.term),
        explanation: '"' + kt.term + '" has the highest combined TF-IDF + TextRank score in this text.',
      });
    }

    // --- Comprehension ---
    const summarySentences = sentences.slice(0, Math.max(perLevel, 1));
    for (let i = 0; i < Math.min(perLevel, summarySentences.length); i++) {
      const s = summarySentences[i];
      const tokens = tokenize(s);
      const topTerm = tokens.length > 0 ? tokens[0] : terms[0];
      const distractors = selectDistractors(topTerm, terms, termVectors, 3);
      quiz.comprehension.push({
        level: 'comprehension',
        bloomLevel: 2,
        question: 'Which statement best summarizes this idea: "' + truncate(s, 80) + '"?',
        prompt: s,
        answer: s,
        distractors: distractors.map((d) => 'The passage is primarily about ' + d.term + '.'),
        options: shuffleDeterministic(
          [s, ...distractors.map((d) => 'The passage is primarily about ' + d.term + '.')],
          s
        ),
        explanation: 'This sentence has high TF-IDF sentence score and central TextRank terms.',
      });
    }

    // --- Application (from causal relations) ---
    for (let i = 0; i < Math.min(perLevel, causal.length); i++) {
      const rel = causal[i];
      const causeTerms = tokenize(rel.cause);
      const answerTerm = causeTerms.length > 0 ? causeTerms[0] : terms[i % terms.length];
      const distractors = selectDistractors(answerTerm, terms, termVectors, 3);
      quiz.application.push({
        level: 'application',
        bloomLevel: 3,
        question: 'If "' + truncate(rel.cause, 60) + '" occurs, what is the most likely result?',
        prompt: rel.sentence,
        answer: truncate(rel.effect, 80),
        distractors: distractors.map((d) => 'It leads to ' + d.term + '.'),
        options: shuffleDeterministic(
          [truncate(rel.effect, 80), ...distractors.map((d) => 'It leads to ' + d.term + '.')],
          rel.effect
        ),
        explanation: 'The text states a causal link via "' + rel.connective + '".',
        connective: rel.connective,
      });
    }

    // Fallback application questions
    while (quiz.application.length < perLevel && terms.length > quiz.application.length) {
      const idx = quiz.application.length;
      const term = terms[idx];
      const distractors = selectDistractors(term, terms, termVectors, 3);
      quiz.application.push({
        level: 'application',
        bloomLevel: 3,
        question: 'A student encounters a new problem involving ' + term + '. Which related concept should they review first?',
        prompt: 'Apply knowledge of ' + term + ' to a novel scenario.',
        answer: term,
        distractors: distractors.map((d) => d.term),
        options: shuffleDeterministic([term, ...distractors.map((d) => d.term)], term),
        explanation: term + ' is a top-ranked concept with strong links to ' + distractors.map((d) => d.term).join(', ') + '.',
      });
    }

    // --- Error spotting ---
    for (let i = 0; i < Math.min(perLevel, terms.length); i++) {
      const correctTerm = terms[i];
      const distractors = selectDistractors(correctTerm, terms, termVectors, 3);
      if (distractors.length === 0) continue;
      const wrongTerm = distractors[0].term;
      const correctAnswer = 'The central concept is ' + correctTerm + ', not ' + wrongTerm + '.';
      quiz.errorSpotting.push({
        level: 'errorSpotting',
        bloomLevel: 4,
        question: 'A classmate wrote: "' + capitalize(wrongTerm) + ' is the most important concept in this passage." What is the error?',
        prompt: 'Spot the error in the statement about ' + wrongTerm + '.',
        answer: correctAnswer,
        distractors: [
          'Nothing is wrong with the statement.',
          'The statement confuses ' + wrongTerm + ' with an unrelated topic.',
          'The statement is too broad to evaluate.',
        ],
        options: shuffleDeterministic(
          [
            correctAnswer,
            'Nothing is wrong with the statement.',
            'The statement confuses ' + wrongTerm + ' with an unrelated topic.',
            'The statement is too broad to evaluate.',
          ],
          correctAnswer
        ),
        explanation: correctTerm + ' outranks ' + wrongTerm + ' by combined TF-IDF + TextRank score.',
        correctTerm,
        wrongTerm,
      });
    }

    return quiz;
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  function truncate(s, n) {
    if (s.length <= n) return s;
    return s.slice(0, n - 1).trimEnd() + '...';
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
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Quiz;
  } else {
    global.StudyLens = global.StudyLens || {};
    global.StudyLens.quiz = Quiz;
    Object.assign(global.StudyLens, Quiz);
  }
})(typeof window !== 'undefined' ? window : globalThis);
